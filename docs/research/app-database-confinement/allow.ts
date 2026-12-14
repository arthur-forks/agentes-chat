// Throwaway measuring code: an allow-list over PostgreSQL's own parser (libpg-query), after the product's guard for
// agents' database queries. It differs in one way that matters: nothing is refused by name. Every key of the tree, every
// function, every type and every relation has to be on a list, so what the list does not know is refused.
import { parse } from "libpg-query";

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
export async function allow(text: string, mode: Mode, schema: string): Promise<Verdict> {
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
  const allowedTop = mode === "read" ? kind === "SelectStmt" : mode === "write" ? DML.has(kind) : DML.has(kind) || DDL.has(kind);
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
      if (!(DML.has(key) || (mode === "migration" && DDL.has(key)))) refuse(`${key} is not allowed.`);
      if (mode === "read" && key !== "SelectStmt") refuse(`${key} is not allowed in a read.`);
    } else if (/^[A-Z]/.test(key)) {
      if (!NODES.has(key)) refuse(`${key} is not allowed.`);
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
      if (!builtin(f, FUNCTIONS)) refuse(`The function ${f.join(".")}() is not allowed.`);
    }
    if (key === "typeName" || key === "TypeName") {
      const t = names(node.names, "A type's name");
      if (!builtin(t, TYPES)) refuse(`The type ${t.join(".")} is not allowed.`);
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
    // The shape (migrations only).
    if (key === "CreateStmt" && node.oncommit !== "ONCOMMIT_NOOP") refuse("ON COMMIT is not allowed.");
    if (key === "IndexStmt" && !INDEX_METHODS.has(String(node.accessMethod))) refuse(`The index method ${node.accessMethod} is not allowed.`);
    if (key === "IndexStmt" && typeof node.idxname === "string" && node.idxname.startsWith("pg_")) refuse("An index's name may not start with pg_.");
    if (key === "Constraint" && !CONSTRAINTS.has(String(node.contype))) refuse(`${String(node.contype).replace("CONSTR_", "")} constraints are not allowed.`);
    if (key === "AlterTableStmt" && node.objtype !== "OBJECT_TABLE") refuse("Only ALTER TABLE is allowed.");
    if (key === "AlterTableCmd" && !ALTER_COMMANDS.has(String(node.subtype))) refuse(`ALTER TABLE ... ${String(node.subtype).replace("AT_", "")} is not allowed.`);
    if (key === "RenameStmt") {
      if (!RENAMES.has(String(node.renameType))) refuse(`Renaming a ${String(node.renameType).replace("OBJECT_", "").toLowerCase()} is not allowed.`);
      if (typeof node.newname === "string" && node.newname.startsWith("pg_")) refuse("A name may not start with pg_.");
    }
    if (key === "DropStmt") {
      if (!OBJECTS.has(String(node.removeType))) refuse(`Dropping a ${String(node.removeType).replace("OBJECT_", "").toLowerCase()} is not allowed.`);
      for (const o of Array.isArray(node.objects) ? node.objects : []) {
        const parts = isObject(o) && isObject(o.List) ? names(o.List.items, "A name") : ["\u0000"];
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
      if (!/^[A-Z]/.test(key) && !FIELDS.has(key)) refuse(`${key} (in ${parent || "the statement"}) is not allowed.`);
      if (isObject(child)) visit(key, child, parent);
      walk(child, /^[A-Z]/.test(key) ? key : parent);
    }
  };
  walk(top, "");
  if (problem) return { ok: false, reason: problem };
  const rows = kind === "SelectStmt" || (isObject(top[kind]) && Array.isArray((top[kind] as Node).returningList));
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
export async function prepare(text: string, values: unknown[], mode: Mode, schema: string): Promise<Verdict & { text?: string }> {
  const first = await allow(text, mode, schema);
  if (!first.ok || first.params.length === 0) return first.ok ? { ...first, text } : first;
  let bytes = Buffer.from(text);
  for (const p of first.params) {
    if (p.n < 1 || p.n > values.length) return { ok: false, reason: `$${p.n} has no value.` };
    const end = p.at + 1 + String(p.n).length;
    bytes = Buffer.concat([bytes.subarray(0, p.at), Buffer.from(literal(values[p.n - 1])), bytes.subarray(end)]);
  }
  const final = bytes.toString();
  const second = await allow(final, mode, schema);
  return second.ok ? { ...second, text: final } : second;
}
