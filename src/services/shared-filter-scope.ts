// Shared resolver from shared-filter-center/filters.ts; only client wiring differs.
// Keep the bodies aligned: the central regression suite verifies this copy.
import { VmswAndHwConfiguration, ConfigurationManagementConfDetectionTimeline } from "@custom-widget/sdk";
import type { VehicleManagementByProjectTable1, VmVehicleManagementMain } from "@custom-widget/sdk";
import type { ObjectSet } from "@osdk/client";
import { client } from "../client.js";

export type Vehicles = ObjectSet<VmVehicleManagementMain>;
export type Associations = ObjectSet<VehicleManagementByProjectTable1>;
type Usages = ObjectSet<VmswAndHwConfiguration>;
type Detections = ObjectSet<ConfigurationManagementConfDetectionTimeline>;
export const MISSING = "__missing__";
export const NO_DETECTION = "__no_detection__";
export const STATUS_ORDER = ["Customer Usage", "Functional Partial", "Blocking Point", "Workshop Activities", "In transit / Shipment", "Flying Test", "Update xCU", "Commissioning Phase 1", "Commissioning Phase 2", "Commissioning Phase 3", "Commissioning Phase 4", "Commissioning Phase 5", "General Assembly", "Scrapped"];
const key = (value: string) => value.trim().replace(/\s+/g, " ").replace(/\s*\/\s*/g, "/").toLowerCase();
export function statusLabel(value: string) {
  return STATUS_ORDER.find(label => key(label) === key(value)) ?? (key(value) === "shipment" ? "In transit / Shipment" : value);
}
export const FIELDS = {
  vehicleId: { label: "Vehicle ID", group: "Identification" },
  contremarque: { label: "Contremarque", group: "Identification" },
  vin: { label: "VIN", group: "Identification" },
  step: { label: "Step", group: "Vehicle attributes" },
  silh: { label: "Silhouette", group: "Vehicle attributes" },
  energy: { label: "Energy", group: "Vehicle attributes" },
  drivetrain: { label: "Drivetrain", group: "Vehicle attributes" },
  powertrain: { label: "Powertrain", group: "Vehicle attributes" },
  aee: { label: "E/E architecture", group: "Vehicle attributes" },
  program: { label: "Program", group: "Vehicle attributes" },
  plateform: { label: "Platform", group: "Vehicle attributes" },
  adasWave: { label: "ADAS Wave", group: "Vehicle attributes" },
  regulation: { label: "Regulation", group: "Vehicle attributes" },
  project: { label: "Project", group: "Project and status" },
  status: { label: "Current real status", group: "Project and status" },
  usageType: { label: "Usage Type", group: "Vehicle usage" },
  usageDetail: { label: "Fleet Name / Customer", group: "Vehicle usage" },
  configuration: { label: "Detected configuration", group: "Detected configuration" },
} as const;
export type Field = keyof typeof FIELDS;
export type Rule = { values: string[]; prefix?: string };
export type State = { version: 1; query: string; rules: Partial<Record<Field, Rule>>; usage?: { mode: "current" | "date"; date?: string }; configuration?: { mode: "latest" | "date"; date?: string } };
export const emptyState = (): State => ({ version: 1, query: "", rules: {} });
export const serialize = (state: State) => JSON.stringify(state);
export function parseState(raw?: string): State {
  if (!raw) return emptyState();
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object") throw new Error("Invalid saved filter state.");
  const state = parsed as Partial<State>;
  if (state.version !== 1 || typeof state.query !== "string" || !state.rules || typeof state.rules !== "object") throw new Error("Unsupported saved filter state.");
  for (const [field, rule] of Object.entries(state.rules)) {
    if (!(field in FIELDS) || !rule || !Array.isArray(rule.values) || rule.values.some(value => typeof value !== "string") || (rule.prefix !== undefined && (field !== "contremarque" || typeof rule.prefix !== "string"))) throw new Error("Invalid saved filter rule.");
  }
  if (state.usage !== undefined && (!state.usage || typeof state.usage !== "object" || !["current", "date"].includes(state.usage.mode) || (state.usage.date !== undefined && (typeof state.usage.date !== "string" || !validUsageDate(state.usage.date))))) throw new Error("Invalid saved usage date.");
  if (state.usage?.mode === "date" && !state.usage.date) throw new Error("Choose a usage assessment date.");
  if (state.configuration !== undefined && (!state.configuration || typeof state.configuration !== "object" || !["latest", "date"].includes(state.configuration.mode) || (state.configuration.date !== undefined && (typeof state.configuration.date !== "string" || !validUsageDate(state.configuration.date))))) throw new Error("Invalid saved configuration date.");
  if (state.configuration?.mode === "date" && !state.configuration.date) throw new Error("Choose a configuration assessment date.");
  return structuredClone(state as State);
}
export function setRule(state: State, field: Field, rule: Rule): State {
  const next = structuredClone(state);
  if (!rule.values.length && !rule.prefix) delete next.rules[field];
  else next.rules[field] = rule;
  return next;
}
export function toggle(state: State, field: Field, value: string, checked: boolean): State {
  const values = state.rules[field]?.values ?? [];
  return setRule(state, field, { values: checked ? [...new Set([...values, value])] : values.filter(item => item !== value) });
}
type Predicate = { $eq: string } | { $isNull: true } | { $gte: string } | { $lt: string } | { $lte: string } | { $gt: string } | { $startsWith: string };
type Clause = { [field: string]: Predicate } | { $and: Clause[] } | { $or: Clause[] };
function prefixEnd(prefix: string): string {
  for (let index = prefix.length - 1; index >= 0; index--) {
    if (prefix.charCodeAt(index) < 65535) return prefix.slice(0, index) + String.fromCharCode(prefix.charCodeAt(index) + 1);
  }
  throw new Error("This prefix is not supported.");
}
export function ruleClause(field: string, rule: Rule): Clause {
  const choices: Clause[] = rule.values.map(value => ({ [field]: value === MISSING ? { $isNull: true } : { $eq: value } }));
  // Lexical bounds implement a literal, case-sensitive prefix. OSDK $startsWith is a term-prefix search.
  if (rule.prefix) choices.push({ $and: [{ [field]: { $gte: rule.prefix } }, { [field]: { $lt: prefixEnd(rule.prefix) } }] });
  if (!choices.length) throw new Error("An empty rule must be removed before querying.");
  return { $or: choices };
}
export interface Links { toAssociations: string; toVehicles: string }
export const LINKS: Links = { toAssociations: "vehicleManagementByProjectTable1s", toVehicles: "vmVehicleManagementMain" };
export interface Scope { vehicles: Vehicles; associations?: Associations }
function pivotToAssociations(source: Vehicles, link: string): Associations {
  if (link !== LINKS.toAssociations) throw new Error("Unexpected association link.");
  return source.pivotTo("vehicleManagementByProjectTable1s");
}
function pivotToVehicles(source: Associations, link: string): Vehicles {
  if (link !== LINKS.toVehicles) throw new Error("Unexpected vehicle link.");
  return source.pivotTo("vmVehicleManagementMain");
}
type Group = { $group: Record<string, string | null | undefined>; $count: number; pkLink?: { exactDistinct: number }; vehicleTitle?: { exactDistinct: number } };
export interface Option { value: string; label: string; count?: number }
const LIMIT = 1000;
async function groups(source: Vehicles | Associations | Usages, field: string): Promise<Group[]> {
  // The selected field comes only from FIELDS; keep this dynamic aggregation boundary isolated.
  return (source as unknown as { aggregate(query: unknown): Promise<Group[]> }).aggregate({
    $select: { $count: "unordered", ...(field === "status" || field === "projectConecned" ? { "pkLink:exactDistinct": "unordered" } : {}), ...(["usageType", "fleetName", "customer"].includes(field) ? { "vehicleTitle:exactDistinct": "unordered" } : {}) },
    $groupBy: { [field]: { $exact: { $limit: LIMIT, $includeNullValue: true } } },
  });
}
function validUsageDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(`${date}T00:00:00.000Z`)) && new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) === date;
}
export function usageInstant(state: State, now = new Date()): string {
  if (state.usage?.mode !== "date") return now.toISOString();
  const date = state.usage.date ?? "";
  if (!validUsageDate(date)) throw new Error("Choose a valid usage assessment date.");
  // The mockup assesses a calendar date at its start in UTC, not the browser's timezone.
  return `${date}T00:00:00.000Z`;
}
export function configurationInstant(state: State, now = new Date()): string {
  if (state.configuration?.mode !== "date") return now.toISOString();
  const date = state.configuration.date ?? "";
  if (!validUsageDate(date)) throw new Error("Choose a valid configuration assessment date.");
  return `${date}T00:00:00.000Z`;
}
const configurationLabel = (value: string) => value === NO_DETECTION ? "No detection record" : value === MISSING ? "No value" : value;
type ConfigurationRow = { id: string; vin?: string; project?: string; vehicleKey?: string; value: string };
const associationKey = (vin: string, project: string) => JSON.stringify([vin, project]);
export async function configurationRows(associations: Associations, state: State, instant = configurationInstant(state)): Promise<ConfigurationRow[]> {
  const rows: ConfigurationRow[] = [];
  let cursor: string | undefined;
  do {
    const page = await associations.fetchPage({ $select: ["vin", "projectConecned", "pkLink"], $pageSize: 500, $nextPageToken: cursor, $snapshot: true });
    for (const row of page.data) rows.push({ id: row.$primaryKey, vin: row.vin, project: row.projectConecned, vehicleKey: row.pkLink, value: NO_DETECTION });
    cursor = page.nextPageToken;
  } while (cursor);
  const pairs = new Map<string, ConfigurationRow[]>();
  for (const row of rows) {
    if (!row.vin || !row.project) continue;
    const pair = associationKey(row.vin, row.project);
    pairs.set(pair, [...(pairs.get(pair) ?? []), row]);
  }
  const vins = [...new Set(rows.filter(row => row.project && row.vin).map(row => row.vin!))];
  for (let index = 0; index < vins.length; index += 500) {
    const batch = vins.slice(index, index + 500);
    const batchVins = new Set(batch);
    const pendingPairs = new Set([...pairs].filter(([, items]) => batchVins.has(items[0].vin!)).map(([pair]) => pair));
    const projects = [...new Set([...pendingPairs].map(pair => pairs.get(pair)![0].project!))];
    let source: Detections = client(ConfigurationManagementConfDetectionTimeline).where({ vin: { $in: batch }, projectConcerned: { $in: projects }, fromDate: { $lte: instant } });
    if (state.configuration?.mode === "date") source = source.where({ $or: [{ toDate: { $gt: instant } }, { toDate: { $isNull: true } }] });
    let token: string | undefined;
    do {
      // Resolve the event BEFORE comparing configuration values. Filtering on
      // confDetected first would incorrectly resurrect an older configuration.
      const page = await source.fetchPage({ $select: ["pk", "vin", "projectConcerned", "confDetected", "fromDate"], $orderBy: { fromDate: "desc", pk: "asc" }, $pageSize: 500, $nextPageToken: token, $snapshot: true });
      for (const event of page.data) {
        if (!event.vin || !event.projectConcerned) continue;
        const pair = associationKey(event.vin, event.projectConcerned);
        if (!pendingPairs.delete(pair)) continue;
        for (const row of pairs.get(pair) ?? []) row.value = event.confDetected ?? MISSING;
      }
      token = page.nextPageToken;
      // Once every requested pair has its latest applicable record, older pages
      // cannot change the answer. Missing pairs require paging to exhaustion.
    } while (token && pendingPairs.size);
  }
  return rows;
}
async function filterConfigurations(associations: Associations, state: State, instant: string): Promise<Associations> {
  const selected = new Set(state.rules.configuration?.values ?? []);
  const rows = await configurationRows(associations, state, instant);
  const ids = rows.filter(row => selected.has(row.value)).map(row => row.id);
  if (!ids.length) return associations.subtract(associations);
  const clauses: { pk: { $in: string[] } }[] = [];
  for (let index = 0; index < ids.length; index += 500) clauses.push({ pk: { $in: ids.slice(index, index + 500) } });
  return associations.where({ $or: clauses });
}
async function configurationOptions(associations: Associations, state: State, selected: string[], search: string): Promise<{ items: Option[]; limited: boolean }> {
  const rows = await configurationRows(associations, state);
  const buckets = new Map<string, { vehicles: Set<string>; reliable: boolean }>();
  for (const row of rows) {
    const bucket = buckets.get(row.value) ?? { vehicles: new Set<string>(), reliable: true };
    if (row.vehicleKey) bucket.vehicles.add(row.vehicleKey);
    else bucket.reliable = false;
    buckets.set(row.value, bucket);
  }
  const choices = new Map<string, Option>([...buckets].map(([value, bucket]) => [value, { value, label: configurationLabel(value), count: bucket.reliable ? bucket.vehicles.size : undefined }]));
  for (const value of selected) if (!choices.has(value)) choices.set(value, { value, label: configurationLabel(value), count: 0 });
  const needle = search.trim().toLowerCase();
  return { items: [...choices.values()].filter(item => !needle || item.label.toLowerCase().includes(needle) || selected.includes(item.value)).sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true })), limited: false };
}
export function usageClause(state: State, instant: string): Clause {
  const clauses: Clause[] = [
    { usageFrom: { $lte: instant } },
    { $or: [{ usageTo: { $gt: instant } }, { usageTo: { $isNull: true } }] },
  ];
  if (state.rules.usageType) clauses.push(ruleClause("usageType", state.rules.usageType));
  if (state.rules.usageDetail) clauses.push({ $or: state.rules.usageDetail.values.map((value): Clause => value === MISSING
    ? { $and: [{ fleetName: { $isNull: true } }, { customer: { $isNull: true } }] }
    : { $or: [{ fleetName: { $eq: value } }, { customer: { $eq: value } }] }) });
  return { $and: clauses };
}
function usageSource(state: State, instant: string): Usages {
  return client(VmswAndHwConfiguration).where(usageClause(state, instant) as Parameters<Usages["where"]>[0]);
}
async function usageOptions(vehicles: Vehicles, state: State, field: "usageType" | "usageDetail", search: string, instant: string): Promise<{ items: Option[]; limited: boolean }> {
  // Only the outgoing usage→vehicle SDK link is confirmed. Restrict facets using
  // the supplied PK vehicle field; page only vehicle PKs, never full usage history.
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await vehicles.fetchPage({ $select: ["title"], $pageSize: 500, $nextPageToken: cursor, $snapshot: true });
    for (const vehicle of page.data) ids.push(vehicle.$primaryKey);
    cursor = page.nextPageToken;
  } while (cursor);
  const merged = new Map<string, Option>();
  let limited = false;
  if (ids.length) {
    const source = usageSource(state, instant);
    const chunks: Usages[] = [];
    for (let index = 0; index < ids.length; index += 500) chunks.push(source.where({ vehicleTitle: { $in: ids.slice(index, index + 500) } }));
    const scoped = chunks.length === 1 ? chunks[0] : chunks[0].union(...chunks.slice(1));
    const properties = field === "usageType" ? ["usageType"] as const : ["fleetName", "customer"] as const;
    const needle = search.trim();
    const results = await Promise.all(properties.map(async property => {
      const searched = needle ? scoped.where({ [property]: { $startsWith: needle } } as Parameters<Usages["where"]>[0]) : scoped;
      const rows = await groups(searched, property);
      return { rows, property };
    }));
    for (const { rows, property } of results) {
      limited ||= rows.length >= LIMIT;
      for (const row of rows.filter(row => field !== "usageDetail" || row.$group[property] != null)) {
        const value = row.$group[property] ?? MISSING;
        const count = row.vehicleTitle?.exactDistinct;
        merged.set(value, { value, label: value === MISSING ? "No value" : value, count: merged.has(value) ? undefined : count });
      }
    }
    if (field === "usageDetail" && !needle) {
      // Missing detail means BOTH fields missing. Do not treat a populated
      // Customer with a missing Fleet as a No value option.
      const missing = await scoped.where({ fleetName: { $isNull: true }, customer: { $isNull: true } }).aggregate({ $select: { "vehicleTitle:exactDistinct": "unordered" } });
      if (missing.vehicleTitle.exactDistinct > 0) merged.set(MISSING, { value: MISSING, label: "No value", count: missing.vehicleTitle.exactDistinct });
    }
  }
  for (const value of state.rules[field]?.values ?? []) if (!merged.has(value)) merged.set(value, { value, label: value === MISSING ? "No value" : value, count: limited || search.trim() ? undefined : 0 });
  return { items: [...merged.values()].sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true })), limited };
}
export async function statusVariants(source: Associations, values: string[]): Promise<string[]> {
  if (!values.some(value => value !== MISSING)) return values;
  const catalogue = await groups(source, "status");
  if (catalogue.length >= LIMIT) throw new Error("Status catalogue limit reached; refusing an incomplete status match.");
  return [...new Set([...values, ...catalogue.flatMap(row => {
    const raw = row.$group.status;
    return raw && values.some(value => statusLabel(value) === statusLabel(raw)) ? [raw] : [];
  })])];
}
export async function resolveScope(base: Vehicles, state: State, links: Links, instant = usageInstant(state), configurationAssessment = configurationInstant(state)): Promise<Scope> {
  const conditions: Clause[] = [];
  for (const [field, rule] of Object.entries(state.rules)) {
    if (field !== "project" && field !== "status" && field !== "usageType" && field !== "usageDetail" && field !== "configuration") conditions.push(ruleClause(field, rule));
  }
  for (const word of state.query.trim().split(/\s+/).filter(Boolean)) {
    conditions.push({ $or: ["title_", "vehicleId", "contremarque", "vin"].map(field => ({ [field]: { $startsWith: word } })) });
  }
  let vehicles = conditions.length ? base.where({ $and: conditions } as Parameters<Vehicles["where"]>[0]) : base;
  if (state.rules.usageType || state.rules.usageDetail) vehicles = vehicles.intersect(usageSource(state, instant).pivotTo("vmVehicleManagementMain"));
  if (!links.toAssociations || !links.toVehicles) {
    if (state.rules.project || state.rules.status || state.rules.configuration) throw new Error("Configure both OSDK association link names to filter Project, Status and Configuration.");
    return { vehicles };
  }
  let associations = pivotToAssociations(vehicles, links.toAssociations);
  const predicates: Clause[] = [];
  if (state.rules.project) predicates.push(ruleClause("projectConecned", state.rules.project));
  if (state.rules.status) predicates.push(ruleClause("status", { values: await statusVariants(associations, state.rules.status.values) }));
  if (predicates.length) associations = associations.where({ $and: predicates } as Parameters<Associations["where"]>[0]);
  if (state.rules.configuration) associations = await filterConfigurations(associations, state, configurationAssessment);
  // No association restriction: retain base vehicles even if they have no project.
  return { vehicles: predicates.length || state.rules.configuration ? vehicles.intersect(pivotToVehicles(associations, links.toVehicles)) : vehicles, associations };
}
export async function counts(scope: Scope): Promise<{ vehicles: number; associations?: number }> {
  const [vehicles, associations] = await Promise.all([
    scope.vehicles.aggregate({ $select: { $count: "unordered" } }),
    scope.associations?.aggregate({ $select: { $count: "unordered" } }),
  ]);
  return { vehicles: vehicles.$count, associations: associations?.$count };
}
export async function options(base: Vehicles, state: State, links: Links, field: Field, search: string): Promise<{ items: Option[]; limited: boolean }> {
  const other = structuredClone(state);
  delete other.rules[field];
  const instant = usageInstant(state);
  const scope = await resolveScope(base, other, links, instant);
  if (field === "configuration") {
    if (!scope.associations) throw new Error("The vehicle–project association population is unavailable.");
    return configurationOptions(scope.associations, other, state.rules.configuration?.values ?? [], search);
  }
  if (field === "usageType" || field === "usageDetail") {
    const result = await usageOptions(scope.vehicles, other, field, search, instant);
    // Facet query excludes its own criterion, but selected zero-result values stay visible.
    for (const value of state.rules[field]?.values ?? []) if (!result.items.some(item => item.value === value)) result.items.push({ value, label: value === MISSING ? "No value" : value, count: result.limited || search.trim() ? undefined : 0 });
    return result;
  }
  if (field === "project") {
    // Main.projectConcerned is an array. Read only this property, across every page;
    // scalar exact-grouping is not assumed to support array properties.
    const counts = new Map<string, number>();
    let cursor: string | undefined;
    do {
      const page = await scope.vehicles.fetchPage({ $select: ["projectConcerned"], $pageSize: 500, $nextPageToken: cursor, $snapshot: true });
      for (const vehicle of page.data) {
        for (const project of new Set(vehicle.projectConcerned ?? [])) counts.set(project, (counts.get(project) ?? 0) + 1);
      }
      cursor = page.nextPageToken;
    } while (cursor);
    for (const value of state.rules.project?.values ?? []) if (!counts.has(value)) counts.set(value, 0);
    const needle = search.trim().toLowerCase();
    return { items: [...counts].map(([value, count]) => ({ value, label: value, count }))
      .filter(item => !needle || item.label.toLowerCase().includes(needle) || state.rules.project?.values.includes(item.value))
      .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true })), limited: false };
  }
  const isAssociation = field === "status";
  const property = field;
  const source = isAssociation ? scope.associations : scope.vehicles;
  if (!source) throw new Error("Configure the association links to load project/status choices.");
  const needle = search.trim().toLowerCase();
  // Search on the server before grouping high-cardinality identifier choices.
  const searchable = !isAssociation && needle
    ? (source as Vehicles).where({ [property]: { $startsWith: search.trim() } } as Parameters<Vehicles["where"]>[0]) : source;
  const rows = await groups(searchable, property);
  const merged = new Map<string, Option>();
  for (const row of rows) {
    const raw = row.$group[property] ?? MISSING;
    const value = field === "status" && raw !== MISSING ? statusLabel(raw) : raw;
    const label = value === MISSING ? "No value" : value;
    const count = row.pkLink?.exactDistinct ?? row.$count;
    const prior = merged.get(value);
    // A vehicle may have several status variants; avoid claiming summed distinct counts.
    merged.set(value, { value, label, count: prior ? undefined : count });
  }
  for (const value of state.rules[field]?.values ?? []) if (!merged.has(value)) merged.set(value, { value, label: value === MISSING ? "No value" : value, count: rows.length < LIMIT && !needle ? 0 : undefined });
  const items = [...merged.values()].filter(option => !needle || option.label.toLowerCase().includes(needle) || state.rules[field]?.values.includes(option.value));
  items.sort((a, b) => field === "status" ? (STATUS_ORDER.indexOf(a.value) < 0 ? 999 : STATUS_ORDER.indexOf(a.value)) - (STATUS_ORDER.indexOf(b.value) < 0 ? 999 : STATUS_ORDER.indexOf(b.value)) || a.label.localeCompare(b.label) : a.label.localeCompare(b.label, "en", { numeric: true }));
  return { items, limited: rows.length >= LIMIT };
}
