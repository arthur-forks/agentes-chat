// Throwaway measuring code: the allow-list of ../allow.ts with the additions that were chosen for the first version,
// each behind a switch so the escapes can be run with one of them, with all or with none. With no addition it gives
// the verdicts of ../allow.ts. Nothing here is product code.
import { parse as parse17 } from "libpg-query";

/** What may be switched on. */
export type Addition = "explain" | "enum" | "merge" | "truncate" | "json" | "range" | "comment";
export const ADDITIONS: Addition[] = ["explain", "enum", "merge", "truncate", "json", "range", "comment"];
export type Options = {
  add?: Addition[];
  /** The app's own enum types, by bare name: the server knows them, the parser cannot. */
  ownTypes?: string[];
  /**
   * Every type name of pg_catalog, read from the server. A bare name is looked for in pg_catalog first, so an enum
   * named like one of them (regclass, xml, oid) would be the catalog's type wherever it is written bare.
   */
  catalogTypes?: Set<string>;
  /** Loose forms, to show what the narrow ones keep out. */
  loose?: { anyBareType?: boolean; explainAnyOption?: boolean; longComment?: boolean; allJsonFunctions?: boolean };
  /** Another build of the parser (the one made from PostgreSQL 18). */
  parse?: (text: string) => Promise<any>;
  /** The names the PostgreSQL 18 build gives to what the list already lets through (NAMES_18), added to the list. */
  names18?: boolean;
};
/** A comment's longest text: it is kept in a catalog of the server's, outside what is counted as the app's size. */
export const COMMENT_MAX = 1024;
/**
 * What the PostgreSQL 18 build calls things the list already lets through: RETURNING is a node of its own, a
 * constraint says it is enforced, a list of values and an array say where they start and end, an option says where
 * its value stands. Nothing here is a new feature.
 */
export const NAMES_18 = { nodes: ["ReturningClause"], fields: ["returningClause", "exprs", "is_enforced", "rexpr_list_start", "rexpr_list_end", "list_start", "list_end", "arg_location"] };

const EXTRA: Record<Addition, { nodes: string; fields: string; functions?: string; types?: string }> = {
  explain: { nodes: "ExplainStmt DefElem", fields: "query options defname defaction" },
  enum: { nodes: "CreateEnumStmt AlterEnumStmt", fields: "vals newVal newValNeighbor newValIsAfter skipIfNewValExists oldVal object", functions: "enum_range enum_first enum_last" },
  merge: { nodes: "MergeStmt MergeWhenClause MergeSupportFunc", fields: "sourceRelation joinCondition mergeWhenClauses matchKind commandType condition values msftype" },
  truncate: { nodes: "TruncateStmt", fields: "relations restart_seqs" },
  json: {
    nodes: "JsonTable JsonTableColumn JsonFuncExpr JsonIsPredicate JsonArgument",
    fields: "context_item format format_type encoding pathspec string name_location passing columns coltype wrapper quotes on_empty on_error btype output returning item_type unique_keys",
  },
  range: {
    nodes: "",
    fields: "",
    functions: "int4range int8range numrange tsrange tstzrange daterange int4multirange int8multirange nummultirange tsmultirange tstzmultirange datemultirange isempty lower_inc upper_inc lower_inf upper_inf range_merge range_agg range_intersect_agg multirange",
    types: "int4range int8range numrange tsrange tstzrange daterange int4multirange int8multirange nummultirange tsmultirange tstzmultirange datemultirange",
  },
  comment: { nodes: "CommentStmt", fields: "objtype object comment" },
};
/** EXPLAIN's options that only change what is printed. ANALYZE, and what needs it, runs the statement. */
const EXPLAIN_OPTIONS = new Set(["verbose", "costs", "format", "summary", "generic_plan", "memory", "buffers"]);
const COMMENT_OBJECTS: Record<string, [number, number]> = { OBJECT_TABLE: [1, 2], OBJECT_VIEW: [1, 2], OBJECT_INDEX: [1, 2], OBJECT_COLUMN: [2, 3], OBJECT_TABCONSTRAINT: [2, 3] };

export type Mode = "read" | "write" | "migration";
export type Verdict =
  | { ok: true; kind: string; rows: boolean; relations: string[]; params: { n: number; at: number }[] }
  | { ok: false; reason: string };

const words = (s: string) => new Set(s.trim().split(/\s+/));

/** Statements. A read is a SELECT alone; a write adds the three that change rows; a migration adds the shape. */
const DML = words("SelectStmt InsertStmt UpdateStmt DeleteStmt");
const DDL = words("CreateStmt IndexStmt ViewStmt AlterTableStmt RenameStmt DropStmt");

/** Node kinds of the tree (its capitalised keys). */
const NODES = words(`
  A_ArrayExpr A_Const A_Expr A_Indices A_Indirection A_Star BoolExpr BooleanTest CaseExpr CaseWhen CoalesceExpr
  CollateClause ColumnRef CommonTableExpr FuncCall GroupingSet Integer Float String Boolean JoinExpr List LockingClause
  MinMaxExpr MultiAssignRef NullTest ParamRef RangeFunction RangeSubselect RangeVar ResTarget RowExpr SQLValueFunction
  SetToDefault SortBy SubLink TypeCast WindowDef IndexElem
  ColumnDef Constraint AlterTableCmd
`);
const DDL_NODES = words("ColumnDef Constraint AlterTableCmd");

/** Fields of those nodes (its lower-case keys). A field that is not here is a feature nobody put on the list. */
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
  tableElts oncommit if_not_exists colname is_local constraints raw_default identity generated collClause
  contype keys including raw_expr cooked_expr generated_when nulls_not_distinct pktable fk_attrs pk_attrs fk_matchtype
  fk_upd_action fk_del_action fk_del_set_cols initially_valid skip_validation is_no_inherit deferrable initdeferred
  idxname accessMethod indexParams indexIncludingParams unique ordering nulls_ordering opclass
  view query replace withCheckOption
  cmds objtype subtype def behavior missing_ok newValue
  renameType relationType subname newname
  objects removeType items
`);

/** Built-in functions that only compute. No function that sleeps, locks, notifies, reads a catalog or runs SQL from text. */
export const FUNCTIONS = words(`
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
`);

/** Column types, and the types a cast may name. */
export const TYPES = words(`
  text varchar bpchar char int2 int4 int8 smallint integer bigint int serial serial4 serial8 bigserial smallserial
  numeric decimal float4 float8 real bool boolean date time timetz timestamp timestamptz interval uuid jsonb json bytea
  tsvector tsquery
`);
const INDEX_METHODS = words("btree hash gin gist");
const VALUE_FUNCTIONS = words(
  "SVFOP_CURRENT_DATE SVFOP_CURRENT_TIME SVFOP_CURRENT_TIME_N SVFOP_CURRENT_TIMESTAMP SVFOP_CURRENT_TIMESTAMP_N SVFOP_LOCALTIME SVFOP_LOCALTIME_N SVFOP_LOCALTIMESTAMP SVFOP_LOCALTIMESTAMP_N",
);
const ALTER_COMMANDS = words(
  "AT_AddColumn AT_DropColumn AT_AlterColumnType AT_ColumnDefault AT_SetNotNull AT_DropNotNull AT_AddConstraint AT_DropConstraint AT_ValidateConstraint",
);
const CONSTRAINTS = words(
  "CONSTR_NULL CONSTR_NOTNULL CONSTR_DEFAULT CONSTR_IDENTITY CONSTR_GENERATED CONSTR_CHECK CONSTR_PRIMARY CONSTR_UNIQUE CONSTR_FOREIGN",
);
const OBJECTS = words("OBJECT_TABLE OBJECT_INDEX OBJECT_VIEW");
const RENAMES = words("OBJECT_TABLE OBJECT_INDEX OBJECT_VIEW OBJECT_COLUMN OBJECT_TABCONSTRAINT");

type Node = Record<string, unknown>;
const isObject = (v: unknown): v is Node => typeof v === "object" && v !== null && !Array.isArray(v);
const svals = (list: unknown): string[] =>
  Array.isArray(list) ? list.map((n) => (isObject(n) && isObject(n.String) ? String(n.String.sval ?? "") : "\u0000")) : [];
/** A built-in by its bare name or as `pg_catalog.name`. */
const builtin = (names: string[], known: ReadonlySet<string>) => {
  const last = names.at(-1) ?? "";
  return (names.length === 1 || (names.length === 2 && names[0] === "pg_catalog")) && known.has(last);
};

/**
 * Checks one statement of an app. `schema` is the app's own; a name may be bare or carry that schema and no other.
 * `params` come back with their byte positions, so the caller can write each value in and check the text it will run.
 */
const built = new Map<string, { nodes: Set<string>; fields: Set<string>; functions: Set<string>; types: Set<string> }>();
const listsFor = (add: Addition[]) => {
  const key = [...add].sort().join(",");
  let l = built.get(key);
  if (!l) {
    const all = (pick: (e: (typeof EXTRA)[Addition]) => string | undefined) => add.flatMap((a) => (pick(EXTRA[a]) ?? "").trim().split(/\s+/).filter(Boolean));
    l = {
      nodes: new Set([...NODES, ...all((e) => e.nodes)]),
      fields: new Set([...FIELDS, ...all((e) => e.fields)]),
      functions: new Set([...FUNCTIONS, ...all((e) => e.functions)]),
      types: new Set([...TYPES, ...all((e) => e.types)]),
    };
    built.set(key, l);
  }
  return l;
};

export async function allow(text: string, mode: Mode, schema: string, opts: Options = {}): Promise<Verdict> {
  const add = new Set(opts.add ?? []);
  const base = listsFor(opts.add ?? []);
  const L = opts.names18 ? { ...base, nodes: new Set([...base.nodes, ...NAMES_18.nodes]), fields: new Set([...base.fields, ...NAMES_18.fields]) } : base;
  const parse = opts.parse ?? parse17;
  const ownTypes = new Set(opts.ownTypes ?? []);
  const shadows = (name: string) => builtin([name], L.types) || (opts.catalogTypes?.has(name) ?? false);
  if (!text.trim()) return { ok: false, reason: "The statement is empty." };
  let tree: { stmts?: { stmt: Node }[] };
  try {
    tree = await parse(text);
  } catch (error) {
    return { ok: false, reason: `PostgreSQL's parser refuses it: ${error instanceof Error ? error.message : error}` };
  }
  const stmts = tree.stmts ?? [];
  if (stmts.length !== 1) return { ok: false, reason: `One statement per call (this is ${stmts.length}).` };
  const top = stmts[0]!.stmt;
  const kind = Object.keys(top)[0] ?? "";
  // The additions' statements: which calls may send each.
  const more = new Set<string>();
  if (add.has("explain")) more.add("ExplainStmt");
  if (add.has("merge") && mode !== "read") more.add("MergeStmt");
  if (add.has("truncate") && mode !== "read") more.add("TruncateStmt");
  if (add.has("enum") && mode === "migration") for (const k of ["CreateEnumStmt", "AlterEnumStmt"]) more.add(k);
  if (add.has("comment") && mode === "migration") more.add("CommentStmt");
  const allowedTop = more.has(kind) || (mode === "read" ? kind === "SelectStmt" : mode === "write" ? DML.has(kind) : DML.has(kind) || DDL.has(kind));
  if (!allowedTop) return { ok: false, reason: `${kind} is not allowed${mode === "migration" ? "" : ` in a ${mode}`}.` };

  let problem: string | null = null;
  const refuse = (reason: string) => {
    problem ??= reason;
  };
  const relations = new Set<string>();
  const ctes = new Set<string>();
  const params: { n: number; at: number }[] = [];
  const names = (list: unknown, what: string) => {
    const s = svals(list);
    if (s.includes("\u0000")) refuse(`${what} is written in a way that is not allowed.`);
    return s;
  };

  const visit = (key: string, node: Node, parent: string) => {
    // Statements inside statements: a CTE that writes, a view's query.
    if (/^[A-Z]/.test(key) && key.endsWith("Stmt")) {
      // An added statement stands only at the top; MERGE may also stand inside EXPLAIN or a WITH, as the other writes do.
      const added = more.has(key) && (node === top[kind] || key === "MergeStmt");
      if (!(added || DML.has(key) || (mode === "migration" && DDL.has(key)))) refuse(`${key} is not allowed.`);
      if (mode === "read" && key !== "SelectStmt" && key !== "ExplainStmt") refuse(`${key} is not allowed in a read.`);
    } else if (/^[A-Z]/.test(key)) {
      if (!L.nodes.has(key)) refuse(`${key} is not allowed.`);
      // A column list after a function in FROM (`jsonb_to_recordset(...) as x(a int)`) is a ColumnDef too.
      if (DDL_NODES.has(key) && mode !== "migration" && !(key === "ColumnDef" && parent === "RangeFunction")) refuse(`${key} is only for migrations.`);
    }
    if (key === "CommonTableExpr" && typeof node.ctename === "string") ctes.add(node.ctename);
    if (key === "lockingClause" || key === "LockingClause") if (mode === "read") refuse("FOR UPDATE is not allowed in a read.");
    if (key === "ParamRef") params.push({ n: Number(node.number ?? 0), at: Number(node.location ?? 0) });
    if (key === "SQLValueFunction" && !VALUE_FUNCTIONS.has(String(node.op))) refuse(`${String(node.op).replace("SVFOP_", "")} is not allowed.`);

    // Anything shaped like a relation, wherever it sits (a target of INSERT is not wrapped in a RangeVar).
    if (typeof node.relname === "string") {
      if (node.catalogname !== undefined) refuse("A name with a database in it is not allowed.");
      if (node.schemaname !== undefined && node.schemaname !== schema) refuse(`The schema ${node.schemaname} is not this app's.`);
      if (node.relpersistence !== undefined && node.relpersistence !== "p") refuse("Temporary and unlogged tables are not allowed.");
      if (node.relname.startsWith("pg_")) refuse(`The name ${node.relname} is not allowed: names that start with pg_ are PostgreSQL's.`);
      relations.add(node.relname);
    }
    if (node.funcname !== undefined) {
      const f = names(node.funcname, "A function's name");
      if (!builtin(f, L.functions)) refuse(`The function ${f.join(".")}() is not allowed.`);
    }
    if (key === "typeName" || key === "TypeName") {
      const t = names(node.names, "A type's name");
      // An enum of the app's own: named with the app's schema, or a bare name the server knows to be one. A bare name
      // nobody vouches for is refused: PostgreSQL looks in pg_catalog first, where regclass and its like live.
      const own =
        add.has("enum") &&
        !shadows(t.at(-1) ?? "") &&
        !(t.at(-1) ?? "").startsWith("pg_") &&
        ((t.length === 2 && t[0] === schema) || (t.length === 1 && (ownTypes.has(t[0]!) || opts.loose?.anyBareType === true)));
      if (!own && !builtin(t, L.types)) refuse(`The type ${t.join(".")} is not allowed.`);
      if (node.pct_type || node.setof) refuse("That way of naming a type is not allowed.");
    }
    if (key === "A_Expr" || key === "SubLink") {
      const o = key === "A_Expr" ? node.name : node.operName;
      const op = o === undefined ? [] : names(o, "An operator");
      if (op.length > 2 || (op.length === 2 && op[0] !== "pg_catalog")) refuse(`The operator ${op.join(".")} is not allowed.`);
    }
    if (node.collname !== undefined) {
      const c = names(node.collname, "A collation");
      if (c.length > 2 || (c.length === 2 && c[0] !== "pg_catalog")) refuse(`The collation ${c.join(".")} is not allowed.`);
    }
    // The additions.
    if (key === "ExplainStmt") {
      for (const o of Array.isArray(node.options) ? node.options : []) {
        const name = isObject(o) && isObject(o.DefElem) ? String(o.DefElem.defname ?? "") : "\u0000";
        if (!EXPLAIN_OPTIONS.has(name) && !(opts.loose?.explainAnyOption && name !== "analyze")) refuse(`EXPLAIN's option ${name.toUpperCase()} is not allowed.`);
      }
      const inner = isObject(node.query) ? (Object.keys(node.query)[0] ?? "") : "";
      if (!(DML.has(inner) || inner === "MergeStmt")) refuse(`EXPLAIN of ${inner} is not allowed.`);
    }
    if (key === "JsonFuncExpr" && node.op !== "JSON_VALUE_OP" && !opts.loose?.allJsonFunctions) refuse(`${String(node.op).replace("_OP", "")} is not allowed.`);
    if (key === "CreateEnumStmt" || key === "AlterEnumStmt") {
      const t = names(node.typeName, "A type's name");
      if (t.length > 2 || (t.length === 2 && t[0] !== schema)) refuse(`The schema ${t[0]} is not this app's.`);
      else if ((t.at(-1) ?? "").startsWith("pg_") || shadows(t.at(-1) ?? "")) refuse(`The name ${t.at(-1)} is not allowed for a type.`);
    }
    if (key === "CommentStmt") {
      const range = COMMENT_OBJECTS[String(node.objtype)];
      if (node.objtype === "OBJECT_TYPE" && add.has("enum")) {
        // The type's name goes through the rule for types.
      } else if (!range) refuse(`A comment on a ${String(node.objtype).replace("OBJECT_", "").toLowerCase()} is not allowed.`);
      else {
        const parts = isObject(node.object) && isObject(node.object.List) ? names(node.object.List.items, "A name") : ["\u0000"];
        if (parts.includes("\u0000") || parts.length < range[0] || parts.length > range[1]) refuse("A name written that way is not allowed.");
        else if (parts.length === range[1] && parts[0] !== schema) refuse(`The schema ${parts[0]} is not this app's.`);
        else if (parts.some((p) => p.startsWith("pg_"))) refuse("Names that start with pg_ are PostgreSQL's.");
      }
      if (typeof node.comment === "string" && Buffer.byteLength(node.comment) > COMMENT_MAX && !opts.loose?.longComment) refuse(`A comment is at most ${COMMENT_MAX} bytes.`);
    }
    // The shape (migrations only).
    if (key === "CreateStmt" && node.oncommit !== "ONCOMMIT_NOOP") refuse("ON COMMIT is not allowed.");
    if (key === "IndexStmt" && !INDEX_METHODS.has(String(node.accessMethod))) refuse(`The index method ${node.accessMethod} is not allowed.`);
    if (key === "IndexStmt" && typeof node.idxname === "string" && node.idxname.startsWith("pg_")) refuse("An index's name may not start with pg_.");
    if (key === "Constraint" && !CONSTRAINTS.has(String(node.contype))) refuse(`${String(node.contype).replace("CONSTR_", "")} constraints are not allowed.`);
    if (key === "AlterTableStmt" && node.objtype !== "OBJECT_TABLE") refuse("Only ALTER TABLE is allowed.");
    if (key === "AlterTableCmd" && !ALTER_COMMANDS.has(String(node.subtype))) refuse(`ALTER TABLE ... ${String(node.subtype).replace("AT_", "")} is not allowed.`);
    if (key === "RenameStmt") {
      if (!(RENAMES.has(String(node.renameType)) || (add.has("enum") && node.renameType === "OBJECT_TYPE"))) refuse(`Renaming a ${String(node.renameType).replace("OBJECT_", "").toLowerCase()} is not allowed.`);
      if (typeof node.newname === "string" && node.newname.startsWith("pg_")) refuse("A name may not start with pg_.");
      if (node.renameType === "OBJECT_TYPE") {
        const parts = isObject(node.object) && isObject(node.object.List) ? names(node.object.List.items, "A name") : ["\u0000"];
        if (parts.includes("\u0000") || parts.length > 2 || (parts.length === 2 && parts[0] !== schema)) refuse("A type named that way is not allowed.");
        if (typeof node.newname === "string" && shadows(node.newname)) refuse(`The name ${node.newname} is not allowed for a type.`);
      }
    }
    if (key === "DropStmt") {
      if (!(OBJECTS.has(String(node.removeType)) || (add.has("enum") && node.removeType === "OBJECT_TYPE"))) refuse(`Dropping a ${String(node.removeType).replace("OBJECT_", "").toLowerCase()} is not allowed.`);
      for (const o of Array.isArray(node.objects) ? node.objects : []) {
        const parts = isObject(o) && isObject(o.List) ? names(o.List.items, "A name") : isObject(o) && isObject(o.TypeName) && node.removeType === "OBJECT_TYPE" ? names(o.TypeName.names, "A name") : ["\u0000"];
        if (parts.includes("\u0000") || parts.length > 2) refuse("A name written that way is not allowed.");
        else if (parts.length === 2 && parts[0] !== schema) refuse(`The schema ${parts[0]} is not this app's.`);
        else if ((parts.at(-1) ?? "").startsWith("pg_")) refuse("Names that start with pg_ are PostgreSQL's.");
      }
    }
  };
  const walk = (value: unknown, parent: string) => {
    if (Array.isArray(value)) return value.forEach((v) => walk(v, parent));
    if (!isObject(value)) return;
    for (const [key, child] of Object.entries(value)) {
      if (!/^[A-Z]/.test(key) && !L.fields.has(key)) refuse(`${key} (in ${parent || "the statement"}) is not allowed.`);
      if (isObject(child)) visit(key, child, parent);
      walk(child, /^[A-Z]/.test(key) ? key : parent);
    }
  };
  walk(top, "");
  if (problem) return { ok: false, reason: problem };
  const rows = kind === "SelectStmt" || kind === "ExplainStmt" || (isObject(top[kind]) && (Array.isArray((top[kind] as Node).returningList) || isObject((top[kind] as Node).returningClause)));
  return { ok: true, kind, rows, relations: [...relations].filter((r) => !ctes.has(r)), params: params.sort((a, b) => b.at - a.at) };
}

/** A value written as an untyped literal, so PostgreSQL works out its type from where it stands, as for a parameter. */
export function literal(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (v instanceof Uint8Array) return `'\\x${Buffer.from(v).toString("hex")}'`;
  const s = typeof v === "string" ? v : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (s.includes("\u0000")) throw new Error("A value may not hold a zero byte.");
  return `'${s.replaceAll("'", "''")}'`;
}

/**
 * The text that will run: each `$n` replaced by its value at the place the parser gave, then checked again as it is.
 * So the text that was checked is the text that runs, whatever a value holds.
 */
export async function prepare(text: string, values: unknown[], mode: Mode, schema: string, opts: Options = {}): Promise<Verdict & { text?: string }> {
  const first = await allow(text, mode, schema, opts);
  if (!first.ok || first.params.length === 0) return first.ok ? { ...first, text } : first;
  let bytes = Buffer.from(text);
  for (const p of first.params) {
    if (p.n < 1 || p.n > values.length) return { ok: false, reason: `$${p.n} has no value.` };
    const end = p.at + 1 + String(p.n).length;
    bytes = Buffer.concat([bytes.subarray(0, p.at), Buffer.from(literal(values[p.n - 1])), bytes.subarray(end)]);
  }
  const final = bytes.toString();
  const second = await allow(final, mode, schema, opts);
  return second.ok ? { ...second, text: final } : second;
}
