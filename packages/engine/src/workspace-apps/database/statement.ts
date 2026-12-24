/**
 * What an app's SQL may be (ADR 0404 §3): every key of PostgreSQL's own parser's tree is on a list here, or the statement
 * is refused. It is one of the two layers around a statement and, for what PostgreSQL lets every role do (read the
 * catalogs, notify, lock), the only one. A name goes on a list only after the escape attempts ran again with it:
 * `packages/engine/test/app-database/escapes.ts`, by `scripts/app-database-test.sh`.
 *
 * The lists are of the parser's version, 17. A newer one renames nodes, so it comes with these rewritten.
 */
import { createHash } from "node:crypto";
import { APP_SQL_COMMENT_BYTES, APP_SQL_PARAMETERS, APP_SQL_STATEMENT_BYTES } from "@agenteschat/adapters/app-guards";
import { parse } from "libpg-query";

/** `read`: a tool declared a read. `migration`: also makes and changes tables, views, indexes and enums. */
export type StatementMode = "read" | "write" | "migration";

/** What the parser can't tell: it reads names, and knows nothing of what a server has by them. */
export interface KnownNames {
  /** The app's enums. */
  enums: ReadonlySet<string>;
  /** Every type of `pg_catalog`, where PostgreSQL looks for a bare name first. */
  types: ReadonlySet<string>;
  /**
   * Every function of `pg_catalog` that one value is enough to call. Where `x.name` and `(x).name` name no column,
   * PostgreSQL calls the function of that name with `x`.
   */
  functions: ReadonlySet<string>;
}

export interface CheckedStatement {
  /** What runs: the statement with its values written in, as it was checked. */
  text: string;
  /** It answers rows, and not a count. */
  rows: boolean;
  /** It may make the app's data larger. */
  grows: boolean;
  /** The enum it makes, or gives this name: what comes after it in its transaction may use it. */
  makes?: string;
  /** Every table and view it names to read, bare. A name `with` gives is among them: the parser knows no difference. */
  reads: string[];
  /** Every table and view it names to change, one inside a `with` too. */
  writes: TableWrite[];
  /** Its count says whether it changed anything: nothing in it writes beside what is counted. */
  counted: boolean;
}

/** One change a statement asks for. An upsert asks for two, and `merge` for all it might do. */
export interface TableWrite {
  table: string;
  how: "insert" | "update" | "delete" | "truncate";
}

export type StatementVerdict =
  | ({ ok: true } & CheckedStatement)
  /** What was refused, to stand after "refused a statement:". `type`: a bare name of a type nobody vouched for. */
  /** `inRead`: it changes something, and what asks may only read. */
  | ({ ok: false; what: string } & Why);
interface Why {
  type?: string;
  inRead?: boolean;
}

const words = (text: string) => new Set(text.trim().split(/\s+/));

const READS = words("SelectStmt");
const WRITES = words("SelectStmt InsertStmt UpdateStmt DeleteStmt MergeStmt");
/** Only at the top of a statement: PostgreSQL has no other place for them. */
const WRITES_ALONE = words("TruncateStmt");
const SHAPES_ALONE = words(
  "CreateStmt IndexStmt ViewStmt AlterTableStmt RenameStmt DropStmt CreateEnumStmt AlterEnumStmt CommentStmt",
);
/** The statement whose `relation` is what it changes, and how. */
const CHANGES: Record<string, (body: Node) => TableWrite["how"][]> = {
  InsertStmt: ({ onConflictClause }) => (onConflictClause === undefined ? ["insert"] : ["insert", "update"]),
  UpdateStmt: () => ["update"],
  DeleteStmt: () => ["delete"],
  MergeStmt: () => ["insert", "update", "delete"],
  TruncateStmt: () => ["truncate"],
};
const COUNTED = words("InsertStmt UpdateStmt DeleteStmt MergeStmt");
const GROWS = words("InsertStmt UpdateStmt MergeStmt IndexStmt AlterTableStmt");

/** The tree's other nodes, its capitalised keys. */
const NODES = words(`
  A_ArrayExpr A_Const A_Expr A_Indices A_Indirection A_Star BoolExpr BooleanTest CaseExpr CaseWhen CoalesceExpr
  CollateClause ColumnRef CommonTableExpr FuncCall GroupingSet Integer Float String Boolean JoinExpr List LockingClause
  MinMaxExpr MultiAssignRef NullTest ParamRef RangeFunction RangeSubselect RangeVar ResTarget RowExpr SQLValueFunction
  SetToDefault SortBy SubLink TypeCast TypeName WindowDef IndexElem MergeWhenClause MergeSupportFunc
  JsonTable JsonTableColumn JsonFuncExpr JsonIsPredicate JsonArgument
  ColumnDef Constraint AlterTableCmd
`);
const SHAPE_NODES = words("ColumnDef Constraint AlterTableCmd");

/** Its fields, the lower-case keys. One that is missing is a feature nobody put on the list. */
const FIELDS = words(`
  stmt stmt_len stmt_location version stmts
  targetList fromClause whereClause groupClause groupDistinct havingClause windowClause sortClause distinctClause
  limitCount limitOffset limitOption valuesLists withClause op all larg rarg lockingClause lockedRels strength waitPolicy
  relation cols selectStmt onConflictClause returningList override usingClause
  action infer indexElems conname targetWhere
  ctes recursive ctename aliascolnames ctematerialized ctequery
  name indirection val location fields
  kind lexpr rexpr boolop args arg nulltesttype booltesttype argisrow defresult expr result
  funcname agg_order agg_filter agg_within_group agg_star agg_distinct func_variadic funcformat over
  partitionClause orderClause frameOptions startOffset endOffset refname
  typeName names typmods typemod typmod arrayBounds
  ival fval sval boolval bsval isnull
  relname schemaname catalogname inh relpersistence alias aliasname colnames
  jointype isNatural quals join_using_alias
  lateral subquery functions ordinality is_rowsfrom coldeflist
  subLinkType testexpr operName subselect
  node sortby_dir sortby_nulls
  elements content lidx uidx is_slice
  row_format number source colno ncolumns collname
  sourceRelation joinCondition mergeWhenClauses matchKind commandType condition values msftype
  relations restart_seqs
  context_item format format_type encoding pathspec string name_location passing columns coltype wrapper quotes on_empty
  on_error btype output returning item_type unique_keys
  tableElts oncommit if_not_exists colname is_local constraints raw_default identity generated collClause
  contype keys including raw_expr cooked_expr generated_when nulls_not_distinct pktable fk_attrs pk_attrs fk_matchtype
  fk_upd_action fk_del_action fk_del_set_cols initially_valid skip_validation is_no_inherit deferrable initdeferred
  idxname accessMethod indexParams indexIncludingParams unique ordering nulls_ordering opclass
  view query replace withCheckOption
  cmds objtype subtype def behavior missing_ok newValue
  renameType relationType subname newname
  objects removeType items
  vals newVal newValNeighbor newValIsAfter skipIfNewValExists oldVal
  object comment
`);

/** Built-ins that only compute: none that sleeps, locks, notifies, sets, reads a catalog or a file, or runs text as SQL. */
export const LISTED_FUNCTIONS: ReadonlySet<string> = words(`
  count sum avg min max array_agg string_agg jsonb_agg jsonb_object_agg json_agg json_object_agg bool_and bool_or every
  bit_and bit_or stddev stddev_samp stddev_pop variance var_samp var_pop corr percentile_cont percentile_disc mode
  row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value
  now current_timestamp statement_timestamp transaction_timestamp clock_timestamp
  date_trunc date_part date_bin extract age make_date make_time make_timestamp make_timestamptz make_interval
  to_char to_date to_timestamp to_number timezone justify_days justify_hours justify_interval isfinite date_add date_subtract
  lower upper initcap casefold length char_length octet_length bit_length btrim ltrim rtrim lpad rpad substring substr
  replace translate concat concat_ws left right position strpos split_part repeat reverse starts_with overlay ascii chr
  regexp_replace regexp_match regexp_matches regexp_split_to_array regexp_split_to_table regexp_like regexp_count
  regexp_substr regexp_instr like_escape similar_to_escape format quote_ident quote_literal quote_nullable md5 sha224
  sha256 sha384 sha512 crc32 encode decode convert_to convert_from get_byte set_byte string_to_array string_to_table
  array_to_string normalize is_normalized unistr to_hex
  abs round ceil ceiling floor trunc mod power pow sqrt cbrt exp ln log log10 sign div pi random width_bucket gcd lcm
  generate_series generate_subscripts unnest array_length array_lower array_upper array_position array_positions
  array_remove array_replace array_append array_prepend array_cat cardinality array_fill array_dims array_ndims trim_array
  array_sort array_reverse array_shuffle num_nulls num_nonnulls
  to_json to_jsonb row_to_json array_to_json json_build_object jsonb_build_object json_build_array jsonb_build_array
  json_object jsonb_object json_array_length jsonb_array_length json_typeof jsonb_typeof
  jsonb_extract_path jsonb_extract_path_text jsonb_object_keys jsonb_each jsonb_each_text jsonb_array_elements
  jsonb_array_elements_text jsonb_pretty jsonb_set jsonb_set_lax jsonb_insert jsonb_strip_nulls jsonb_path_query
  jsonb_path_query_array jsonb_path_query_first jsonb_path_exists jsonb_path_match jsonb_to_record jsonb_to_recordset
  jsonb_concat jsonb_delete jsonb_delete_path jsonb_contains jsonb_exists
  to_tsvector to_tsquery plainto_tsquery phraseto_tsquery websearch_to_tsquery ts_rank ts_rank_cd ts_headline setweight
  strip tsvector_to_array array_to_tsvector numnode querytree ts_delete ts_filter
  gen_random_uuid uuidv4 uuidv7 uuid_extract_timestamp uuid_extract_version
  pg_typeof pg_column_size
  enum_range enum_first enum_last
  int4range int8range numrange tsrange tstzrange daterange int4multirange int8multirange nummultirange tsmultirange
  tstzmultirange datemultirange isempty lower_inc upper_inc lower_inf upper_inf range_merge range_agg
  range_intersect_agg multirange
`);

/** Of the functions that only compute, those off the list whose names people give to columns. */
const COLUMN_NAMES = words(`
  name area center degrees diagonal diameter family gamma height host money network oid path point polygon radius scale
  slope width xml
`);

/** Types of a column, and the ones a cast may name. */
const TYPES = words(`
  text varchar bpchar char int2 int4 int8 smallint integer bigint int numeric decimal float4 float8 real bool boolean date time timetz timestamp timestamptz interval uuid jsonb json bytea
  tsvector tsquery
  int4range int8range numrange tsrange tstzrange daterange int4multirange int8multirange nummultirange tsmultirange
  tstzmultirange datemultirange
`);
const SERIALS = words("serial serial2 serial4 serial8 bigserial smallserial");
const INDEX_METHODS = words("btree hash gin gist");
/** `CURRENT_DATE` and its like, and no `CURRENT_USER`. */
const VALUE_FUNCTIONS = words(`
  SVFOP_CURRENT_DATE SVFOP_CURRENT_TIME SVFOP_CURRENT_TIME_N SVFOP_CURRENT_TIMESTAMP SVFOP_CURRENT_TIMESTAMP_N
  SVFOP_LOCALTIME SVFOP_LOCALTIME_N SVFOP_LOCALTIMESTAMP SVFOP_LOCALTIMESTAMP_N
`);
const ALTER_COMMANDS = words(`
  AT_AddColumn AT_DropColumn AT_AlterColumnType AT_ColumnDefault AT_SetNotNull AT_DropNotNull AT_AddConstraint
  AT_DropConstraint AT_ValidateConstraint
`);
const CONSTRAINTS = words(`
  CONSTR_NULL CONSTR_NOTNULL CONSTR_DEFAULT CONSTR_IDENTITY CONSTR_GENERATED CONSTR_CHECK CONSTR_PRIMARY CONSTR_UNIQUE
  CONSTR_FOREIGN
`);
/** An enum is not dropped in the first version. */
const DROPS = words("OBJECT_TABLE OBJECT_INDEX OBJECT_VIEW");
const RENAMES = words("OBJECT_TABLE OBJECT_INDEX OBJECT_VIEW OBJECT_COLUMN OBJECT_TABCONSTRAINT OBJECT_TYPE");
/** What may be commented on, and how many names say which without its schema. */
const COMMENTS: Record<string, number> = {
  OBJECT_TABLE: 1,
  OBJECT_VIEW: 1,
  OBJECT_INDEX: 1,
  OBJECT_COLUMN: 2,
  OBJECT_TABCONSTRAINT: 2,
};

type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value);
const isKind = (key: string) => /^[A-Z]/.test(key);

/** `CreateFunctionStmt` as people write it: CREATE FUNCTION. */
const spoken = (name: string) =>
  name
    .replace(/Stmt$/, "")
    .replace(/^(OBJECT|CONSTR|SVFOP|AT)_/, "")
    .replace(/_(OP|N)$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .toUpperCase();

class Refused extends Error {
  constructor(
    readonly what: string,
    readonly why: Why,
  ) {
    super(what);
  }
}
const refuse = (what: string, why: Why = {}): never => {
  throw new Refused(what, why);
};
const refuseInRead = (what: string) => refuse(`${what} in a read`, { inRead: true });

/** The names a list of strings spells; anything else in it is a way of writing one that isn't allowed. */
function namesOf(list: unknown): string[] {
  if (!Array.isArray(list)) return refuse("a name written that way");
  return list.map((one) =>
    isNode(one) && isNode(one.String) ? String(one.String.sval ?? "") : refuse("a name written that way"),
  );
}
/** The same of a node `List`, as DROP, RENAME and COMMENT hold what they act on. */
const objectNames = (object: unknown) => namesOf(isNode(object) && isNode(object.List) ? object.List.items : null);

/** A name of PostgreSQL's own, bare or as `pg_catalog.name`. */
const isBuiltIn = (names: string[], known: ReadonlySet<string>) =>
  known.has(names.at(-1) ?? "") && (names.length === 1 || (names.length === 2 && names[0] === "pg_catalog"));

const notPostgres = (name: string | undefined) => {
  if (name?.startsWith("pg_")) refuse(`the name ${name}, as names that start with pg_ are PostgreSQL's`);
};

/** What of a parsed statement the lists don't have a place for throws `Refused`. */
class Reader {
  /** By their place: the parser holds one of them twice in `set (a, b) = ($1, $2)`. */
  readonly params = new Map<number, number>();
  grows = false;
  makes: string | undefined;
  readonly reads = new Set<string>();
  readonly writes: TableWrite[] = [];
  readonly targets = new Set<unknown>();

  constructor(
    private readonly mode: StatementMode,
    private readonly schema: string,
    private readonly known: KnownNames,
  ) {}

  /** The one statement of a text. */
  top(statement: Node) {
    const [kind = ""] = Object.keys(statement);
    const inside = this.mode === "read" ? READS : WRITES;
    const alone =
      (this.mode !== "read" && WRITES_ALONE.has(kind)) || (this.mode === "migration" && SHAPES_ALONE.has(kind));
    if (!alone && !inside.has(kind)) {
      if (WRITES.has(kind) || WRITES_ALONE.has(kind)) refuseInRead(spoken(kind));
      refuse(SHAPES_ALONE.has(kind) ? `${spoken(kind)} outside an App migration` : spoken(kind));
    }
    if (alone) {
      const body = statement[kind] as Node;
      this.visit(kind, body);
      this.walk(body, kind);
    } else this.walk(statement, "");
    return { kind, body: statement[kind] as Node };
  }

  private walk(value: unknown, parent: string): void {
    if (Array.isArray(value)) {
      for (const one of value) this.walk(one, parent);
      return;
    }
    if (!isNode(value)) return;
    for (const [key, child] of Object.entries(value)) {
      if (isKind(key)) this.node(key, parent);
      else if (!FIELDS.has(key)) refuse(`${spoken(key)}${parent && ` in ${spoken(parent)}`}`);
      if (isNode(child)) this.visit(key, child);
      this.walk(child, isKind(key) ? key : parent);
    }
  }

  private node(key: string, parent: string) {
    if (key.endsWith("Stmt")) {
      if (!WRITES.has(key)) refuse(spoken(key));
      if (this.mode === "read" && !READS.has(key)) refuseInRead(spoken(key));
      if (GROWS.has(key)) this.grows = true;
      return;
    }
    if (!NODES.has(key)) refuse(spoken(key));
    // The columns of a function's rows, `as x(a int, b text)`, are the same node as a table's.
    if (SHAPE_NODES.has(key) && this.mode !== "migration" && !(key === "ColumnDef" && parent === "RangeFunction"))
      refuse(`${spoken(key)} outside an App migration`);
  }

  private visit(key: string, node: Node) {
    this.changes(key, node);
    // Wherever a table is named: what an INSERT writes to is no `RangeVar`.
    if (typeof node.relname === "string") {
      this.table(node);
      if (!this.targets.has(node)) this.reads.add(node.relname);
    }
    if (node.funcname !== undefined) {
      const names = namesOf(node.funcname);
      if (!isBuiltIn(names, LISTED_FUNCTIONS)) refuse(`the function ${names.join(".")}()`);
    }
    if (node.collname !== undefined) this.ofPostgres("collation", namesOf(node.collname));
    switch (key) {
      case "ParamRef":
        this.params.set(Number(node.location ?? 0), Number(node.number ?? 0));
        return;
      case "ColumnRef":
        this.afterDot(node.fields, 1);
        return;
      case "A_Indirection":
        this.afterDot(node.indirection, 0);
        return;
      case "SQLValueFunction":
        if (!VALUE_FUNCTIONS.has(String(node.op))) refuse(spoken(String(node.op)));
        return;
      case "LockingClause":
        if (this.mode === "read") refuseInRead("FOR UPDATE");
        return;
      case "A_Expr":
        this.ofPostgres("operator", namesOf(node.name));
        return;
      case "SubLink":
        if (node.operName !== undefined) this.ofPostgres("operator", namesOf(node.operName));
        return;
      // `typeName` is a field of a cast and of a column, `TypeName` the node on its own.
      case "typeName":
      case "TypeName":
        this.type(node);
        return;
      case "JsonFuncExpr":
        if (node.op !== "JSON_VALUE_OP") refuse(String(node.op).replace(/_OP$/, ""));
        return;
      case "CreateStmt":
        if (node.oncommit !== "ONCOMMIT_NOOP") refuse("ON COMMIT");
        return;
      case "IndexStmt":
        if (!INDEX_METHODS.has(String(node.accessMethod))) refuse(`the index method ${node.accessMethod}`);
        notPostgres(node.idxname as string | undefined);
        return;
      case "Constraint":
        if (!CONSTRAINTS.has(String(node.contype))) refuse(`the constraint ${spoken(String(node.contype))}`);
        return;
      case "AlterTableStmt":
        if (node.objtype !== "OBJECT_TABLE") refuse(`ALTER ${spoken(String(node.objtype))}`);
        return;
      case "AlterTableCmd":
        if (!ALTER_COMMANDS.has(String(node.subtype))) refuse(`ALTER TABLE … ${spoken(spaced(String(node.subtype)))}`);
        return;
      case "CreateEnumStmt":
      case "AlterEnumStmt":
        this.ownType(namesOf(node.typeName));
        return;
      case "RenameStmt":
        this.rename(node);
        return;
      case "DropStmt":
        if (!DROPS.has(String(node.removeType))) refuse(`DROP ${spoken(String(node.removeType))}`);
        for (const object of node.objects as unknown[]) this.own(objectNames(object), 1);
        return;
      case "CommentStmt":
        this.comment(node);
        return;
    }
  }

  /** What a statement changes, met before the names in it are. */
  private changes(key: string, node: Node) {
    const how = CHANGES[key]?.(node) ?? [];
    if (how.length === 0) return;
    for (const one of [node.relation ?? node.relations].flat()) {
      const target = isNode(one) && isNode(one.RangeVar) ? one.RangeVar : one;
      if (!isNode(target)) continue;
      this.targets.add(target);
      for (const each of how) this.writes.push({ table: String(target.relname), how: each });
    }
  }

  private table({ relname, schemaname, catalogname, relpersistence }: Node) {
    if (catalogname !== undefined) refuse("a name with a database in it");
    if (schemaname !== undefined && schemaname !== this.schema) refuse(`the schema ${schemaname}`);
    if (relpersistence !== undefined && relpersistence !== "p") refuse("a temporary or unlogged table");
    notPostgres(relname as string);
  }

  /** The names from `first` on of what stands after a dot, any of which PostgreSQL may read as a call. */
  private afterDot(names: unknown, first: number) {
    if (!Array.isArray(names)) return refuse("a name written that way");
    for (const one of names.slice(first)) {
      if (!isNode(one) || !isNode(one.String)) continue;
      const name = String(one.String.sval ?? "");
      if (!this.known.functions.has(name) || LISTED_FUNCTIONS.has(name) || TYPES.has(name) || COLUMN_NAMES.has(name))
        continue;
      refuse(`the name ${name} after a dot, as PostgreSQL has a function of that name`);
    }
  }

  /** A thing of the app's own, named by `bare` names or by one more, its schema in front. */
  private own(names: string[], bare: number) {
    if (names.length < bare || names.length > bare + 1) refuse("a name written that way");
    if (names.length === bare + 1 && names[0] !== this.schema) refuse(`the schema ${names[0]}`);
    for (const name of names.slice(-bare)) notPostgres(name);
  }

  private ownType(names: string[]) {
    this.own(names, 1);
    this.makes = names.at(-1);
    this.freeTypeName(names.at(-1) as string);
  }
  /** PostgreSQL would take the catalog's type wherever such a name is written bare. */
  private freeTypeName(name: string) {
    if (TYPES.has(name) || SERIALS.has(name) || this.known.types.has(name))
      refuse(`the name ${name} for a type, as PostgreSQL has one`);
  }

  private type(node: Node) {
    const names = namesOf(node.names);
    if (node.pct_type || node.setof) refuse("a type named that way");
    if (isBuiltIn(names, TYPES)) return;
    const name = names.at(-1) as string;
    if (SERIALS.has(name)) refuse(`the type ${name}, in place of which there are identity columns`);
    const taken = this.known.types.has(name) || name.startsWith("pg_");
    if (!taken && names.length === 2 && names[0] === this.schema) return;
    if (!taken && names.length === 1 && this.known.enums.has(name)) return;
    refuse(`the type ${names.join(".")}`, taken || names.length > 1 ? {} : { type: name });
  }

  private ofPostgres(what: string, names: string[]) {
    if (names.length > 2 || (names.length === 2 && names[0] !== "pg_catalog")) refuse(`the ${what} ${names.join(".")}`);
  }

  private rename(node: Node) {
    if (!RENAMES.has(String(node.renameType))) refuse(`renaming a ${spoken(String(node.renameType)).toLowerCase()}`);
    notPostgres(node.newname as string);
    if (node.renameType !== "OBJECT_TYPE") return;
    this.ownType(objectNames(node.object));
    this.makes = node.newname as string;
    this.freeTypeName(this.makes);
  }

  private comment(node: Node) {
    const bare = COMMENTS[String(node.objtype)];
    if (bare === undefined) return refuse(`a comment on a ${spoken(String(node.objtype)).toLowerCase()}`);
    this.own(objectNames(node.object), bare);
    if (typeof node.comment === "string" && Buffer.byteLength(node.comment) > APP_SQL_COMMENT_BYTES)
      refuse(`a comment of more than ${APP_SQL_COMMENT_BYTES} bytes`);
  }
}
const spaced = (subtype: string) => subtype.replace(/([a-z])([A-Z])/g, "$1_$2");

async function read(text: string, mode: StatementMode, schema: string, known: KnownNames) {
  let tree: { stmts?: { stmt?: Node }[] };
  try {
    tree = (await parse(text)) as typeof tree;
  } catch (error) {
    if (error instanceof RangeError) throw error;
    if (!text.trim()) return refuse("an empty text");
    return refuse(`its text (${error instanceof Error ? error.message : error})`);
  }
  const statements = tree.stmts ?? [];
  const [first] = statements;
  if (!first?.stmt) return refuse("an empty text");
  if (statements.length > 1) refuse(`${statements.length} statements in one text`);
  const reader = new Reader(mode, schema, known);
  const { kind, body } = reader.top(first.stmt);
  const { reads, writes } = reader;
  return {
    reads: [...reads],
    writes,
    counted: COUNTED.has(kind) && reader.targets.size === 1,
    rows: kind === "SelectStmt" || Array.isArray(body.returningList),
    grows: reader.grows || GROWS.has(kind),
    makes: reader.makes,
    params: reader.params,
  };
}

const TOO_LARGE = `a statement of more than ${APP_SQL_STATEMENT_BYTES / 1024 / 1024} MB with its values`;

/** A value as an untyped literal: PostgreSQL works out its type from where it stands, as it does for a parameter. */
function literal(value: string | null): string {
  if (value === null) return " NULL ";
  if (value.includes("\u0000")) refuse("a value with a zero byte in it");
  // `standard_conforming_strings` is pinned where this runs, so a backslash is itself.
  return ` '${value.replaceAll("'", "''")}' `;
}

/**
 * Checks one statement of an app and writes its values in, each `$n` at the place the parser gave. The text that comes
 * out was checked as it is, whatever a value holds. `schema` is the app's own: a name is bare or carries that one.
 */
export async function checkStatement(
  text: string,
  values: readonly (string | null)[],
  { mode, schema, known }: { mode: StatementMode; schema: string; known: KnownNames },
): Promise<StatementVerdict> {
  try {
    if (values.length > APP_SQL_PARAMETERS) refuse(`more than ${APP_SQL_PARAMETERS} parameters`);
    const size = values.reduce((sum, value) => sum + Buffer.byteLength(value ?? ""), Buffer.byteLength(text));
    if (size > APP_SQL_STATEMENT_BYTES) refuse(TOO_LARGE);
    const given = await read(text, mode, schema, known);
    if (given.params.size === 0) {
      const { params: _, ...checked } = given;
      return { ok: true, text, ...checked };
    }
    const source = Buffer.from(text);
    const parts: string[] = [];
    let from = 0;
    let bytes = 0;
    for (const [at, number] of [...given.params].sort(([a], [b]) => a - b)) {
      if (number < 1 || number > values.length) refuse(`$${number}, which has no value`);
      const written = literal(values[number - 1] as string | null);
      bytes += written.length;
      // One value may stand in many places.
      if (bytes > APP_SQL_STATEMENT_BYTES) refuse(TOO_LARGE);
      parts.push(source.toString("utf8", from, at), written);
      from = at + 1 + String(number).length;
    }
    const written = parts.join("") + source.toString("utf8", from);
    const { params: _, ...checked } = await read(written, mode, schema, known);
    return { ok: true, text: written, ...checked };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, what: error.what, ...error.why };
    if (error instanceof RangeError) return { ok: false, what: "a statement nested that deep" };
    throw error;
  }
}

/** One statement of a text that holds several, and the line it starts on. */
export interface PlacedStatement {
  text: string;
  line: number;
}

/** What stands before a statement, which the parser counts in. */
const BEFORE = /^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/;

/** The statements of a migration's file, each still to be checked. A text the parser can't read has none. */
export async function splitStatements(
  text: string,
): Promise<{ ok: true; statements: PlacedStatement[] } | { ok: false; what: string; line?: number }> {
  let tree: { stmts?: { stmt_location?: number; stmt_len?: number }[] };
  try {
    tree = (await parse(text)) as typeof tree;
  } catch (error) {
    if (error instanceof RangeError) return { ok: false, what: "a statement nested that deep" };
    const { message, sqlDetails } = error as Error & { sqlDetails?: { cursorPosition?: number } };
    const at = sqlDetails?.cursorPosition;
    return { ok: false, what: message, ...(at !== undefined && at >= 0 && { line: lineAt(text, at) }) };
  }
  // The parser counts bytes, and in them a text is walked once.
  const source = Buffer.from(text);
  let [seen, line] = [0, 1];
  const statements = (tree.stmts ?? []).map(({ stmt_location: from = 0, stmt_len: length }) => {
    const one = source.toString("utf8", from, length ? from + length : undefined);
    const start = from + Buffer.byteLength(BEFORE.exec(one)?.[0] ?? "");
    for (; seen < start; seen++) if (source[seen] === 10) line++;
    return { text: one, line };
  });
  return { ok: true, statements };
}
const lineAt = (text: string, at: number) => text.slice(0, at).split("\n").length;

/**
 * What the lists allow, as one word that changes with them. A migration is checked once, as it is applied: where a list
 * is another than it was checked by, what it left in the app's tables is checked again (ADR 0404 §5).
 */
export const LISTS = createHash("sha256")
  .update(
    JSON.stringify(
      [
        ...[
          READS,
          WRITES,
          WRITES_ALONE,
          SHAPES_ALONE,
          NODES,
          SHAPE_NODES,
          FIELDS,
          LISTED_FUNCTIONS,
          COLUMN_NAMES,
          TYPES,
        ],
        ...[INDEX_METHODS, VALUE_FUNCTIONS, ALTER_COMMANDS, CONSTRAINTS, DROPS, RENAMES],
        new Set(Object.keys(COMMENTS)),
      ].map((list) => [...list].sort()),
    ),
  )
  .digest("hex")
  .slice(0, 16);
