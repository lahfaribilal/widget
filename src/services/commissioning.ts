import type { ObjectSet } from "@osdk/client";
import type { VehicleManagementByProjectTable1, VmVehicleManagementMain, VmVehiclesProjectHistorization, VmVehicleProjectionByProject, VmswAndHwConfiguration } from "@custom-widget/sdk";

export const PAGE_SIZE = 50;
export const CHOICE_PAGE_SIZE = 200;
export const CHOICE_CONCURRENCY = 3;
export const CHOICE_CACHE_TTL_MS = 5 * 60_000;
const FACET_LIMIT = 10_000;
export type PopulationSource = ObjectSet<VehicleManagementByProjectTable1>;
export type VehicleSource = ObjectSet<VmVehicleManagementMain>;
export type ProjectionSource = ObjectSet<VmVehicleProjectionByProject>;
export type StatusHistorySource = ObjectSet<VmVehiclesProjectHistorization>;
export type UsageSource = ObjectSet<VmswAndHwConfiguration>;
export const STATUS_ORDER = [
  "Customer Usage", "Functional Partial", "Blocking Point", "Workshop Activities", "In transit / Shipment",
  "Flying Test", "Update xCU", "Commissioning Phase 1", "Commissioning Phase 2", "Commissioning Phase 3",
  "Commissioning Phase 4", "Commissioning Phase 5", "General Assembly", "Scrapped",
] as const;

const statusKey = (value: string) => value.trim().replace(/\s+/g, " ").replace(/\s*\/\s*/g, "/").toLowerCase();
const STATUS_LABELS = new Map<string, string>(STATUS_ORDER.map(value => [statusKey(value), value]));
STATUS_LABELS.set("shipment", "In transit / Shipment");

export function normalizeStatus(value: string): string {
  return STATUS_LABELS.get(statusKey(value)) ?? value;
}

export function compareStatuses(left: string, right: string): number {
  const rank = (value: string) => STATUS_ORDER.findIndex(status => status === normalizeStatus(value));
  const a = rank(left), b = rank(right);
  return (a < 0 ? STATUS_ORDER.length : a) - (b < 0 ? STATUS_ORDER.length : b) || left.localeCompare(right);
}

export function expandStatusValues(selected: readonly string[], stored: readonly string[] = []): string[] {
  const canonical = new Set(selected.map(normalizeStatus));
  return [...new Set([...selected, ...selected.map(normalizeStatus), ...stored.filter(value => canonical.has(normalizeStatus(value)))])];
}
export const VEHICLE_FIELDS = ["title", "title_", "vin", "vehicleId", "contremarque"] as const;
export const CHARACTERISTIC_LABELS = {
  vehicleId: "Vehicle ID", contremarque: "Contremarque", vin: "VIN", usageType: "Usage Type",
  energy: "Energy", silh: "Model / silhouette", step: "Build step", powertrain: "Powertrain",
  drivetrain: "Transmission / drivetrain", aee: "E/E architecture", program: "Program",
  plateform: "Platform", regulation: "Regulation",
} as const;
export type CharacteristicField = keyof typeof CHARACTERISTIC_LABELS;
export const CHARACTERISTIC_FIELDS = Object.keys(CHARACTERISTIC_LABELS) as CharacteristicField[];
export type CharacteristicSelections = Partial<Record<CharacteristicField, string[]>>;
export type CharacteristicOptions = Record<CharacteristicField, FilterOption[]>;

export interface VehicleRecord extends Partial<Record<CharacteristicField, string | null>> {
  title?: string | null;
  title_?: string | null;
  vin?: string | null;
  vehicleId?: string | null;
  contremarque?: string | null;
}

export const IDENTIFIER_LABELS = { title_: "Title" , vin: "VIN", vehicleId: "Vehicle ID", contremarque: "Contremarque" } as const;
export type VehicleIdentifier = keyof typeof IDENTIFIER_LABELS;

export function vehicleIdentifierText(row: CommissioningRow, identifier: VehicleIdentifier): string {
  return row[identifier] || `${IDENTIFIER_LABELS[identifier]} not available`;
}

export const DATE_FIELDS = [
  "comInTheory",
  "comOutTheory",
  "comInReal",
  "comOutReal",
] as const;

export type DateField = (typeof DATE_FIELDS)[number];
export type CommissioningDates = Record<DateField, string | null>;

export const DATE_LABELS: Record<DateField, string> = {
  comInTheory: "Com In Theory",
  comOutTheory: "Com Out Theory",
  comInReal: "Com In Real",
  comOutReal: "Com Out Real",
};

export const PROJECT_FIELDS = [
  "pkLink", "vin", "projectConecned", "status", "_Operationnal",
  ...DATE_FIELDS,
] as const;

export interface ProjectRecord {
  $primaryKey: string;
  pkLink?: string | null;
  vin?: string | null;
  projectConecned?: string | null;
  status?: string | null;
  _Operationnal?: string | null;
  comInTheory?: string | null;
  comOutTheory?: string | null;
  comInReal?: string | null;
  comOutReal?: string | null;
}

export interface CommissioningRow {
  key: string;
  vehicleKey: string;
  vin: string;
  vehicleId: string;
  contremarque: string;
  title_: string;
  vehicleFound: boolean;
  project: string;
  status: string;
  operational: string | null;
  dates: CommissioningDates;
}

export interface ProjectPage {
  data: readonly ProjectRecord[];
  nextPageToken?: string;
}

export interface CommissioningPage {
  rows: CommissioningRow[];
  nextPageToken?: string;
}

export interface FilterOption {
  value: string;
  count: number;
}

export interface PopulationOptions {
  projects: FilterOption[];
  statuses: FilterOption[];
  limited: boolean;
  statusVariants?: string[];
}

export interface PopulationCounts {
  associations: number;
  vehicles: number;
}
export type DateErrors = Partial<Record<DateField, string>>;

export interface DateDraft {
  base: CommissioningRow;
  dates: CommissioningDates;
  status?: string;
  operational?: string | null;
}

export interface CommentDraft {
  row: CommissioningRow;
  base: string | null;
  value: string | null;
}

export const OPERATIONAL_VALUES = ["25%", "50%", "75%"] as const;
export const isFunctionalPartial = (status: string): boolean => normalizeStatus(status) === "Functional Partial";

export interface CommissioningUpdate {
  project: string;
  changedFields: string[];
  status?: string;
  operational?: string;
  comInTheory?: string;
  comOutTheory?: string;
  comInReal?: string;
  comOutReal?: string;
  historic?: string;
}

interface CommissioningSaveOperation {
  kind: "project" | "comment";
  row: CommissioningRow;
  parameters: CommissioningUpdate;
}

export interface ProjectionFields {
  status: string;
  startDate: string;
  endDate: string;
  operational: string;
}

export interface ProjectionDraft extends ProjectionFields {
  removed?: boolean;
  projectionKey?: string;
  historyKey?: string;
  base?: ProjectionFields;
  id: number;
  row: CommissioningRow;
}

export type SaveOperation = CommissioningSaveOperation | {
  kind: "projectionDelete";
  id: number;
  row: CommissioningRow;
  parameters: { project: string; projection: string };
} | {
  kind: "projectionEdit";
  id: number;
  row: CommissioningRow;
  parameters: ProjectionFields & { project: string; projection: string; currentUser: string };
} | {
  kind: "projection";
  id: number;
  row: CommissioningRow;
  parameters: ProjectionFields & { project: string; currentUser: string };
};

export interface SaveFailure {
  operation: SaveOperation;
  message: string;
}

export interface PopulationFilters {
  search: string;
  projects: string[];
  statuses: string[];
  unfinishedOnly: boolean;
  characteristics?: CharacteristicSelections;
}

export const EMPTY_FILTERS: PopulationFilters = {
  search: "", projects: [], statuses: [], unfinishedOnly: false, characteristics: {},
};

export const SHARED_FILTER_FIELDS = [
  "projects", "statuses", "vehicleId", "contremarque", "vin", "usageType", "energy", "silh", "step", "drivetrain",
] as const;
export type SharedFilterField = typeof SHARED_FILTER_FIELDS[number];
export type SharedFilters = Partial<Record<SharedFilterField, string[]>>;

// UI uses an empty value for Not specified. Keep an actual empty string distinct.
export const EMPTY_STRING_CHOICE = "__empty_string__";
export const filterValueLabel = (value: string) => value === EMPTY_STRING_CHOICE ? "Empty string" : value || "Not specified";
export interface SharedFilterState {
  version: 1;
  query: string;
  rules: Record<string, { values: string[]; prefix?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}
export function readSharedFilterState(raw?: string): SharedFilterState {
  if (!raw) return { version: 1, query: "", rules: {} };
  const state = JSON.parse(raw) as SharedFilterState;
  if (!state || state.version !== 1 || typeof state.query !== "string" || !state.rules || typeof state.rules !== "object" || Array.isArray(state.rules)) throw new Error("Unsupported shared filter state.");
  for (const rule of Object.values(state.rules)) {
    if (!rule || !Array.isArray(rule.values) || rule.values.some(value => typeof value !== "string") || (rule.prefix !== undefined && typeof rule.prefix !== "string")) throw new Error("Invalid shared filter rule.");
  }
  return state;
}
const sharedField = (field: string) => field === "projects" ? "project" : field === "statuses" ? "status" : field;
const fromSharedValue = (value: string) => value === "__missing__" ? "" : value === "" ? EMPTY_STRING_CHOICE : value;
const toSharedValue = (value: string) => value === "" ? "__missing__" : value === EMPTY_STRING_CHOICE ? "" : value;
export function filtersFromSharedState(state: SharedFilterState, unfinishedOnly = false): PopulationFilters {
  const values = (field: string) => (state.rules[sharedField(field)]?.values ?? []).map(fromSharedValue);
  return {
    search: state.query, projects: values("projects"), statuses: values("statuses").map(normalizeStatus), unfinishedOnly,
    characteristics: Object.fromEntries(CHARACTERISTIC_FIELDS.map(field => [field, values(field)])),
  };
}
/** Patch only controls changed by Commissioning; retain dates, prefixes and other criteria. */
export function patchSharedFilterState(state: SharedFilterState, previous: PopulationFilters, next: PopulationFilters): SharedFilterState {
  const rules = { ...state.rules };
  for (const field of ["projects", "statuses", ...CHARACTERISTIC_FIELDS] as const) {
    const before = field === "projects" || field === "statuses" ? previous[field] : previous.characteristics?.[field] ?? [];
    const after = field === "projects" || field === "statuses" ? next[field] : next.characteristics?.[field] ?? [];
    if (sameSelection(before, after)) continue;
    const key = sharedField(field);
    if (!after.length) delete rules[key];
    else {
      rules[key] = { ...rules[key], values: after.map(toSharedValue) };
      // Selecting explicit Contremarques replaces its inherited prefix criterion.
      if (field === "contremarque") delete rules[key].prefix;
    }
  }
  return { ...state, query: previous.search === next.search ? state.query : next.search, rules };
}

/** Scope existing choice loaders by unexposed criteria only; covered controls keep
 * their existing broadening behavior rather than using the final filtered set. */
export function additionalSharedChoiceState(raw?: string): string | undefined {
  const state = readSharedFilterState(raw);
  const covered = new Set<string>(["project", "status", ...CHARACTERISTIC_FIELDS]);
  const rules: SharedFilterState["rules"] = {};
  for (const [field, rule] of Object.entries(state.rules)) {
    if (!covered.has(field)) rules[field] = rule;
    // Literal prefix has no corresponding Commissioning control. Retain it as
    // an independent constraint, including ORed exact values on that same rule.
    else if (field === "contremarque" && rule.prefix) rules[field] = rule;
  }
  // Main's usage summary cannot represent a historical assessment date.
  const usage = state.usage as { mode?: string } | undefined;
  if (usage?.mode === "date" && state.rules.usageType) rules.usageType = state.rules.usageType;
  return Object.keys(rules).length ? JSON.stringify({ ...state, query: "", rules }) : undefined;
}

/** Usage choices come from effective history, matching the central filter's date semantics. */
export async function loadSharedUsageOptions(source: UsageSource, vehicles: VehicleSource, raw: string, signal: AbortSignal): Promise<FilterOption[]> {
  const state = readSharedFilterState(raw);
  const usage = state.usage as { mode?: string; date?: string } | undefined;
  if (usage?.mode === "date" && dayNumber(usage.date) === null) throw new Error("Choose a valid usage assessment date.");
  const instant = usage?.mode === "date" ? `${usage.date}T00:00:00.000Z` : new Date().toISOString();
  const keys = new Set<string>();
  let token: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await vehicles.fetchPage({ $select: ["title"], $pageSize: 500, $nextPageToken: token, $snapshot: true });
    for (const row of page.data) keys.add(row.$primaryKey);
    token = page.nextPageToken;
  } while (token);
  if (!keys.size) return [];
  const clauses: { vehicleTitle: { $in: string[] } }[] = [];
  const values = [...keys];
  for (let index = 0; index < values.length; index += 500) clauses.push({ vehicleTitle: { $in: values.slice(index, index + 500) } });
  // usageFrom is inclusive; usageTo is exclusive. Preserve existing overlaps.
  let scoped = source.where({ $or: clauses }).where({ usageFrom: { $lte: instant }, $or: [{ usageTo: { $gt: instant } }, { usageTo: { $isNull: true } }] });
  const detail = state.rules.usageDetail;
  if (detail?.values.length) scoped = scoped.where({ $or: detail.values.map(value => value === "__missing__"
    ? { fleetName: { $isNull: true as const }, customer: { $isNull: true as const } }
    : { $or: [{ fleetName: { $eq: value } }, { customer: { $eq: value } }] }) });
  const groups = await scoped.aggregate({ $select: { $count: "unordered" }, $groupBy: { usageType: { $exact: { $limit: FACET_LIMIT, $includeNullValue: true } } } });
  signal.throwIfAborted();
  if (groups.length >= FACET_LIMIT) throw new Error("Too many usage types. Refine the base scope.");
  return groups.map(group => ({ value: group.$group.usageType === "" ? EMPTY_STRING_CHOICE : group.$group.usageType ?? "", count: group.$count }));
}

export function sharedFilterValues(filters: PopulationFilters, field: SharedFilterField): string[] {
  return field === "statuses" ? [...new Set(filters.statuses.map(normalizeStatus))]
    : field === "projects" ? filters.projects : filters.characteristics?.[field] ?? [];
}

export function sameSelection(left: readonly string[] = [], right: readonly string[] = []): boolean {
  return JSON.stringify([...new Set(left)].sort()) === JSON.stringify([...new Set(right)].sort());
}

/** Only apply changed host fields, so a delayed echo cannot erase another pending local selection. */
export function syncSharedFilters(current: PopulationFilters, previous: SharedFilters, incoming: SharedFilters): PopulationFilters {
  let result = current;
  for (const field of SHARED_FILTER_FIELDS) {
    if (sameSelection(previous[field], incoming[field])) continue;
    const values = [...new Set((incoming[field] ?? []).map(value => field === "statuses" ? normalizeStatus(value) : value))];
    // Missing values are widget-local: Workshop's string-term bridge cannot represent them.
    if (sharedFilterValues(result, field).includes("") && !values.includes("")) values.push("");
    if (sameSelection(sharedFilterValues(result, field), values)) continue;
    result = field === "projects" || field === "statuses"
      ? { ...result, [field]: values }
      : { ...result, characteristics: { ...result.characteristics, [field]: values } };
  }
  return result;
}

const DAY_MS = 86_400_000;

/** Interpret ontology Dates as calendar dates, independently of DST and time zone. */
export function dayNumber(value: string | null | undefined): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date.getTime() / DAY_MS;
}

export function daysBetween(start: string | null, end: string | null): number | null {
  const first = dayNumber(start);
  const last = dayNumber(end);
  return first === null || last === null ? null : last - first;
}

export function dateFromDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

const RECORDED_HISTORY = "TimeLine_View";
const PROJECTED_HISTORY = "Timeline_view Projection";

export interface StatusHistoryRecord {
  $primaryKey?: string;
  draftId?: number;
  status?: string | null;
  operational?: string | null;
  draft?: boolean;
  hitorizationSource?: string | null;
  statusStartTime?: string | null;
  statusEndTime?: string | null;
  startDateProjection?: string | null;
  endDateProjection?: string | null;
}

export async function loadStatusHistory(source: StatusHistorySource, projectKey: string, signal: AbortSignal): Promise<StatusHistoryRecord[]> {
  const history = source.where({
    $and: [
      { projectPk: { $eq: projectKey } },
      { $or: [RECORDED_HISTORY, PROJECTED_HISTORY].map(value => ({ hitorizationSource: { $eq: value } })) },
    ],
  });
  const records: StatusHistoryRecord[] = [];
  const seenTokens = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await history.fetchPage({
      $select: ["status", "operational", "hitorizationSource", "statusStartTime", "statusEndTime", "startDateProjection", "endDateProjection"],
      $pageSize: PAGE_SIZE, $nextPageToken: cursor, $snapshot: true,
    });
    signal.throwIfAborted();
    records.push(...page.data);
    cursor = page.nextPageToken;
    if (cursor && seenTokens.has(cursor)) throw new Error("Status history returned a repeated page token.");
    if (cursor) seenTokens.add(cursor);
  } while (cursor);
  return records;
}

interface StatusSegment {
  start: number;
  end: number;
  status: string;
  projected: boolean;
  operational?: string;
  draft?: boolean;
}

export const STATUS_MARKER_WIDTH = 40;

export function layoutStatusSegments(segments: readonly StatusSegment[], start: number, span: number, pixels: number) {
  const bars: StatusSegment[] = [];
  const markers: { left: number; segments: StatusSegment[] }[] = [];
  if (pixels <= 0) return { bars: [...segments], markers };

  const halfMarker = Math.min(STATUS_MARKER_WIDTH / 2, pixels / 2);
  for (const segment of segments) {
    if ((segment.end - segment.start) / span * pixels >= 8) {
      bars.push(segment);
      continue;
    }
    const center = ((segment.start + segment.end) / 2 - start) / span * pixels;
    const left = Math.max(halfMarker, Math.min(pixels - halfMarker, center));
    const previous = markers[markers.length - 1];
    if (previous && left - previous.left < STATUS_MARKER_WIDTH + 4) previous.segments.push(segment);
    else markers.push({ left, segments: [segment] });
  }
  return { bars, markers };
}

export function statusBoundaryDate(day: number): Date {
  const dateDay = Math.floor(day);
  const midnight = new Date(dateFromDay(dateDay) + "T00:00:00");
  const nextMidnight = new Date(midnight);
  nextMidnight.setDate(nextMidnight.getDate() + 1);
  // Match the local-day fraction used by timestampDay, including DST transitions.
  return new Date(midnight.getTime() + Math.round((day - dateDay) * (nextMidnight.getTime() - midnight.getTime())));
}

function timestampDay(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) return null;
  // Align timestamp events with the same local calendar as the widget's Today.
  const midnight = new Date(time);
  midnight.setHours(0, 0, 0, 0);
  const nextMidnight = new Date(midnight);
  nextMidnight.setDate(nextMidnight.getDate() + 1);
  const day = Date.UTC(time.getFullYear(), time.getMonth(), time.getDate()) / DAY_MS;
  return day + (time.getTime() - midnight.getTime()) / (nextMidnight.getTime() - midnight.getTime());
}

function projectionDays(record: StatusHistoryRecord) {
  const start = dayNumber(record.startDateProjection) ?? timestampDay(record.statusStartTime);
  const end = dayNumber(record.endDateProjection) ?? timestampDay(record.statusEndTime);
  return start === null || end === null ? null : { start: Math.floor(start), end: Math.floor(end) + 1 };
}

export function previewProjection(draft: ProjectionFields): StatusHistoryRecord {
  return {
    status: draft.status, operational: draft.operational, startDateProjection: draft.startDate,
    endDateProjection: draft.endDate, hitorizationSource: PROJECTED_HISTORY, draft: true,
  };
}

/** Resolve the projection object through its explicit Gantt link, scoped to this association. */
export async function loadProjectionKey(source: ProjectionSource, projectKey: string, historyKey: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const page = await source.where({ $and: [
    { projectPk: { $eq: projectKey } }, { historyRecordId: { $eq: historyKey } },
  ] }).fetchPage({ $select: ["historyRecordId"], $pageSize: 2 });
  signal.throwIfAborted();
  if (page.data.length !== 1 || page.nextPageToken || !page.data[0]?.$primaryKey) {
    throw new Error("A unique projection linked to this timeline entry could not be found.");
  }
  return page.data[0].$primaryKey;
}

export function projectionFieldsFromHistory(record: StatusHistoryRecord): ProjectionFields | undefined {
  const range = projectionDays(record);
  if (record.hitorizationSource !== PROJECTED_HISTORY || !range || range.end <= range.start) return;
  return { status: normalizeStatus(record.status || ""), startDate: dateFromDay(range.start),
    endDate: dateFromDay(range.end - 1), operational: record.operational || "" };
}

export function applyProjectionDrafts(history: readonly StatusHistoryRecord[], drafts: readonly ProjectionDraft[]): StatusHistoryRecord[] {
  const replaced = new Set(drafts.map(draft => draft.historyKey).filter(Boolean));
  return [...history.filter(record => !record.$primaryKey || !replaced.has(record.$primaryKey)),
    ...drafts.filter(draft => !draft.removed).map(draft => ({ ...previewProjection(draft), $primaryKey: draft.historyKey, draftId: draft.id }))];
}

/** Undo restores an earlier edit, or clears the draft when only removal was staged. */
export function undoProjectionRemoval(draft: ProjectionDraft): ProjectionDraft | undefined {
  const base = draft.base;
  if (base && (Object.keys(base) as (keyof ProjectionFields)[]).every(field => base[field] === draft[field])) return;
  return { ...draft, removed: false };
}

export function validateProjection(fields: ProjectionFields, history: readonly StatusHistoryRecord[]):
  { field: keyof ProjectionFields; message: string } | undefined {
  if (!STATUS_ORDER.some(status => status === fields.status)) return { field: "status", message: "Select a projected status." };
  const start = dayNumber(fields.startDate);
  const end = dayNumber(fields.endDate);
  if (start === null) return { field: "startDate", message: "Enter a start date." };
  if (end === null) return { field: "endDate", message: "Enter an end date." };
  if (end < start) return { field: "endDate", message: "End date must be on or after start date." };
  if (isFunctionalPartial(fields.status) && !OPERATIONAL_VALUES.some(value => value === fields.operational)) {
    return { field: "operational", message: "Select % Operational for Functional Partial." };
  }
  for (const record of history) {
    if (record.hitorizationSource !== PROJECTED_HISTORY) continue;
    const range = projectionDays(record);
    if (!range || range.end <= range.start) {
      return { field: "startDate", message: "An existing projection has missing or invalid dates." };
    }
    if (start < range.end && range.start <= end) {
      const status = normalizeStatus(record.status || "projected status");
      return { field: "startDate", message: `Overlaps ${status} (${formatDate(dateFromDay(range.start))} – ${formatDate(dateFromDay(range.end - 1))}). Choose different dates.` };
    }
  }
}

export function consolidateStatusHistory(history: readonly StatusHistoryRecord[], dates: CommissioningDates, today: string): StatusSegment[] {
  const actualStart = dayNumber(dates.comInReal);
  const todayDay = dayNumber(today);
  const actualEnd = dates.comOutReal ? dayNumber(dates.comOutReal) : todayDay;
  const recordedEnd = actualEnd === null || todayDay === null ? null : Math.min(todayDay, actualEnd) + 1;
  const intervals: StatusSegment[] = [];
  for (const record of history) {
    const status = record.status?.trim();
    if (!status) continue;
    const projected = record.hitorizationSource === PROJECTED_HISTORY;
    let start: number;
    let end: number;
    if (projected) {
      const range = projectionDays(record);
      if (!range) continue;
      ({ start, end } = range);
    } else {
      const fromTime = timestampDay(record.statusStartTime);
      const toTime = timestampDay(record.statusEndTime);
      if (record.hitorizationSource !== RECORDED_HISTORY || actualStart === null || recordedEnd === null || fromTime === null) continue;
      if (record.statusEndTime && toTime === null) continue;
      start = Math.max(actualStart, fromTime);
      end = Math.min(recordedEnd, toTime ?? recordedEnd);
    }
    if (start < end) intervals.push({
      start, end, status: normalizeStatus(status), projected,
      ...(record.draft ? { draft: true } : {}),
      ...(projected && record.operational ? { operational: record.operational } : {}),
    });
  }

  // Visit each change in boundaries; projections win over recorded periods.
  // The latest start resolves overlaps for intervals of the same kind.
  const boundaries = [...new Set(intervals.flatMap(({ start, end }) => [start, end]))].sort((a, b) => a - b);
  intervals.sort((a, b) => Number(b.projected) - Number(a.projected) || b.start - a.start
    || a.end - b.end || a.status.localeCompare(b.status));
  const segments: StatusSegment[] = [];
  let previousSource: StatusSegment | undefined;
  for (let index = 0; index < boundaries.length - 1; index++) {
    const start = boundaries[index]!;
    const end = boundaries[index + 1]!;
    const source = intervals.find(interval => interval.start <= start && interval.end >= end);
    if (!source) continue;
    const previous = segments[segments.length - 1];
    if (previous && previousSource === source && previous.end === start) previous.end = end;
    else segments.push({ ...source, start, end });
    previousSource = source;
  }
  return segments;
}

export function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function formatDate(value: string | null, includeYear = true): string {
  const day = dayNumber(value);
  if (day === null) return value || "Not set";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit", month: "short", year: includeYear ? "numeric" : undefined,
    timeZone: "UTC",
  }).format(new Date(day * DAY_MS));
}

export function validateDates(dates: CommissioningDates, today: string): DateErrors {
  if (dayNumber(today) === null) throw new Error("Today must be a valid YYYY-MM-DD date.");
  const errors: DateErrors = {};
  for (const field of DATE_FIELDS) {
    if (dates[field] && dayNumber(dates[field]) === null) errors[field] = "Enter a valid calendar date.";
  }
  for (const [start, end] of [
    ["comInTheory", "comOutTheory"], ["comInReal", "comOutReal"],
  ] as const) {
    const duration = daysBetween(dates[start], dates[end]);
    if (duration !== null && duration < 0) {
      errors[start] = "Start must be on or before end.";
      errors[end] = "End must be on or after start.";
    }
  }
  for (const field of ["comInReal", "comOutReal"] as const) {
    if (dayNumber(dates[field]) !== null && dates[field]! > today) {
      errors[field] = "Real date cannot be in the future.";
    }
  }
  return errors;
}

export interface Assessment {
  phase: "Completed" | "Ongoing" | "Not started";
  tone: "green" | "yellow" | "orange" | "blue" | "neutral" | "invalid";
  label: string;
  detail: string;
  theoryDuration: number | null;
  realDuration: number | null;
  endDelay: number | null;
  startDelay: number | null;
  warnings: string[];
  errors: DateErrors;
}

export function assessCommissioning(dates: CommissioningDates, today: string): Assessment {
  const errors = validateDates(dates, today);
  const completed = Boolean(dates.comOutReal);
  const started = Boolean(dates.comInReal);
  const theoryDuration = daysBetween(dates.comInTheory, dates.comOutTheory);
  const realDuration = started ? daysBetween(dates.comInReal, dates.comOutReal || today) : null;
  const warnings: string[] = [];
  if (!dates.comInTheory) warnings.push("Theory start missing");
  if (!dates.comOutTheory) warnings.push("Theory end missing");
  if (completed && !started) warnings.push("Real start missing");

  const result: Assessment = {
    phase: completed ? "Completed" : started ? "Ongoing" : "Not started",
    tone: "neutral", label: "Not assessable", detail: "Comparison unavailable",
    theoryDuration: theoryDuration !== null && theoryDuration >= 0 ? theoryDuration : null,
    realDuration: realDuration !== null && realDuration >= 0 ? realDuration : null,
    endDelay: completed || started ? daysBetween(dates.comOutTheory, dates.comOutReal || today) : null,
    startDelay: started ? daysBetween(dates.comInTheory, dates.comInReal) : null,
    warnings, errors,
  };

  if (Object.keys(errors).length) return { ...result, tone: "invalid", label: "Check dates", detail: "Correct the highlighted fields" };
  if (!completed && !started) {
    const delay = daysBetween(dates.comInTheory, today);
    if (delay !== null && delay > 0) {
      return { ...result, tone: "blue", label: "Start overdue", detail: `Planned start +${delay} d`, startDelay: delay };
    }
    return {
      ...result, tone: dates.comInTheory ? "blue" : "neutral",
      label: dates.comInTheory ? "Planned" : "Dates to complete",
      detail: dates.comInTheory ? `Start ${formatDate(dates.comInTheory)}` : "Commissioning dates not set",
    };
  }
  if (completed && !dates.comOutTheory) {
    return { ...result, tone: "green", label: "On time", detail: "Theory end missing · KPI fallback" };
  }
  if (completed && dates.comOutReal! <= dates.comOutTheory!) {
    return { ...result, tone: "green", label: "On time", detail: "Real end within Theory end" };
  }
  if (!completed && dates.comOutTheory && today <= dates.comOutTheory) {
    return { ...result, tone: "blue", label: "Within Theory end", detail: "As of today" };
  }
  if (!dates.comOutTheory) return { ...result, detail: "As of today · Theory end missing" };
  const suffix = completed ? "" : " · as of today";
  if (result.theoryDuration === null || result.realDuration === null) {
    return { ...result, label: "Late", detail: `Duration unavailable${suffix}` };
  }
  const exceeded = result.realDuration > result.theoryDuration;
  return {
    ...result, tone: exceeded ? "orange" : "yellow", label: "Late",
    detail: `Duration ${exceeded ? "exceeded" : "respected"}${suffix}`,
  };
}

type StringCondition = { $eq: string } | { $isNull: true } | { $startsWith: string };
export type PopulationCondition =
  | { projectConecned: StringCondition }
  | { status: StringCondition }
  | { vin: StringCondition }
  | { pkLink: StringCondition }
  | { comOutReal: { $isNull: true } }
  | { $and: PopulationCondition[] }
  | { $or: PopulationCondition[] };

type VehicleCondition = Partial<Record<CharacteristicField, StringCondition>>
  | { $and: VehicleCondition[] } | { $or: VehicleCondition[] };

export function buildCharacteristicFilter(selections: CharacteristicSelections = {}): VehicleCondition | undefined {
  const fields: VehicleCondition[] = [];
  for (const field of CHARACTERISTIC_FIELDS) {
    const values = selections[field];
    if (values?.length) fields.push({ $or: values.flatMap<VehicleCondition>(value => value
      ? [{ [field]: { $eq: value === EMPTY_STRING_CHOICE ? "" : value } }]
      : [{ [field]: { $isNull: true } }, { [field]: { $eq: "" } }]) });
  }
  return fields.length ? { $and: fields } : undefined;
}

export function populationFilterKey(filters: PopulationFilters): string {
  return JSON.stringify([
    filters.search.trim().toLowerCase(),
    [...filters.projects].sort(),
    [...filters.statuses].sort(),
    filters.unfinishedOnly,
    CHARACTERISTIC_FIELDS.map(field => [...(filters.characteristics?.[field] ?? [])].sort()),
  ]);
}

export function buildPopulationFilter(filters: PopulationFilters, vehicleKeys: readonly string[] = [], statusVariants: readonly string[] = []): PopulationCondition | undefined {
  const conditions: PopulationCondition[] = [];
  if (filters.projects.length) {
    conditions.push({ $or: filters.projects.flatMap<PopulationCondition>(value => value
      ? [{ projectConecned: { $eq: value === EMPTY_STRING_CHOICE ? "" : value } }]
      : [{ projectConecned: { $isNull: true } }, { projectConecned: { $eq: "" } }]) });
  }
  if (filters.statuses.length) {
    conditions.push({ $or: expandStatusValues(filters.statuses, statusVariants).flatMap<PopulationCondition>(value => value
      ? [{ status: { $eq: value === EMPTY_STRING_CHOICE ? "" : value } }]
      : [{ status: { $isNull: true } }, { status: { $eq: "" } }]) });
  }
  const search = filters.search.trim();
  if (search) conditions.push({ $or: [
    { vin: { $startsWith: search } },
    ...vehicleKeys.map<PopulationCondition>(key => ({ pkLink: { $eq: key } })),
  ] });
  if (filters.unfinishedOnly) conditions.push({ comOutReal: { $isNull: true } });
  return conditions.length ? { $and: conditions } : undefined;
}

/** Search business fields across all vehicles, then match their titles to association pkLink values. */
export async function searchVehicleKeys(source: VehicleSource, search: string, signal: AbortSignal): Promise<string[]> {
  signal.throwIfAborted();
  const prefix = search.trim();
  if (!prefix) return [];
  const matching = source.where({ $or: [
    { vin: { $startsWith: prefix } }, { vehicleId: { $startsWith: prefix } },
    { contremarque: { $startsWith: prefix } }, { title_: { $startsWith: prefix } },
  ] });
  const keys = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await matching.fetchPage({
      $select: ["title"], $pageSize: PAGE_SIZE, $nextPageToken: cursor, $snapshot: true,
    });
    signal.throwIfAborted();
    for (const vehicle of page.data) if (vehicle.title) keys.add(vehicle.title);
    cursor = page.nextPageToken;
    if (cursor && seenCursors.has(cursor)) throw new Error("Vehicle search returned a repeated page token. Reload the results.");
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  return [...keys];
}

async function filteredPopulation(
  source: PopulationSource, filters: PopulationFilters, signal: AbortSignal, vehicles?: VehicleSource,
): Promise<PopulationSource> {
  const keys = vehicles && filters.search.trim() ? await searchVehicleKeys(vehicles, filters.search, signal) : [];
  signal.throwIfAborted();
  const variants = filters.statuses.some(Boolean) ? await loadStoredStatuses(source) : [];
  signal.throwIfAborted();
  const condition = buildPopulationFilter(filters, keys, variants);
  const population = condition ? source.where(condition) : source;
  const characteristics = buildCharacteristicFilter(filters.characteristics);
  if (!characteristics) return population;
  if (!vehicles) throw new Error("Vehicle characteristics require a connected vehicle source.");
  const matching = vehicles.where(characteristics);
  const vehicleKeys = new Set<string>();
  let cursor: string | undefined;
  const seenCursors = new Set<string>();
  do {
    signal.throwIfAborted();
    const page = await matching.fetchPage({ $select: ["title"], $pageSize: PAGE_SIZE, $nextPageToken: cursor, $snapshot: true });
    signal.throwIfAborted();
    for (const vehicle of page.data) if (vehicle.title) vehicleKeys.add(vehicle.title);
    cursor = page.nextPageToken;
    if (cursor && seenCursors.has(cursor)) throw new Error("Vehicle characteristics returned a repeated page token. Reload the results.");
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  // Contradictory equality predicates safely represent an empty match set.
  const matches: PopulationCondition = vehicleKeys.size
    ? { $or: [...vehicleKeys].map(key => ({ pkLink: { $eq: key } })) }
    : { $and: [{ pkLink: { $eq: "" } }, { pkLink: { $eq: "no-matching-vehicle" } }] };
  // Keep all conditions in one where call; callers need not depend on where-merging semantics.
  return source.where(condition ? { $and: [condition, matches] } : matches);
}

export function normalizeProjectPage(page: ProjectPage, vehicles: ReadonlyMap<string, VehicleRecord> = new Map()): CommissioningPage {
  const records = new Map<string, CommissioningRow>();
  for (const record of page.data) {
    if (!record.$primaryKey) throw new Error("A vehicle-project record has no primary key.");
    const vehicle = record.pkLink ? vehicles.get(record.pkLink) : undefined;
    records.set(record.$primaryKey, {
      key: record.$primaryKey,
      vehicleKey: record.pkLink ?? "",
      vin: record.vin?.trim() || vehicle?.vin?.trim() || "",
      vehicleId: vehicle?.vehicleId?.trim() || "",
      contremarque: vehicle?.contremarque?.trim() || "",
      title_: vehicle?.title_?.trim() || "",
      vehicleFound: Boolean(vehicle),
      project: record.projectConecned ?? "",
      status: record.status ?? "",
      operational: record._Operationnal ?? null,
      dates: {
        comInTheory: record.comInTheory || null,
        comOutTheory: record.comOutTheory || null,
        comInReal: record.comInReal || null,
        comOutReal: record.comOutReal || null,
      },
    });
  }
  return { rows: [...records.values()], nextPageToken: page.nextPageToken };
}

/** Property-based join: pkLink equals the vehicle's title; no SDK link is required. */
export async function loadVehiclesForPage(
  source: VehicleSource, records: readonly ProjectRecord[], signal: AbortSignal,
  fields: readonly (typeof VEHICLE_FIELDS[number] | CharacteristicField)[] = VEHICLE_FIELDS,
  pageSize = PAGE_SIZE,
): Promise<Map<string, VehicleRecord>> {
  signal.throwIfAborted();
  const keys = [...new Set(records.map(record => record.pkLink).filter((key): key is string => Boolean(key)))];
  const vehicles = new Map<string, VehicleRecord>();
  if (!keys.length) return vehicles;
  const requested = new Set(keys);
  const matching = source.where({ $or: keys.map(key => ({ title: { $eq: key } })) });
  let cursor: string | undefined;
  const seenCursors = new Set<string>();
  do {
    signal.throwIfAborted();
    const page = await matching.fetchPage({
      $select: [...fields], $pageSize: pageSize, $nextPageToken: cursor, $snapshot: true,
    });
    signal.throwIfAborted();
    for (const vehicle of page.data) {
      if (!vehicle.title || !requested.has(vehicle.title)) continue;
      if (vehicles.has(vehicle.title)) throw new Error("Multiple vehicles match the same vehicle-project reference. Check vehicle title uniqueness.");
      vehicles.set(vehicle.title, vehicle);
    }
    cursor = page.nextPageToken;
    if (cursor && seenCursors.has(cursor)) throw new Error("Vehicle lookup returned a repeated page token. Reload the results.");
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  return vehicles;
}

/** Choices use distinct linked vehicles in the bound population and selected projects, as in the mockup. */
export async function loadCharacteristicOptions(
  source: PopulationSource, vehicles: VehicleSource, projects: string[], signal: AbortSignal,
  onProgress?: (options: CharacteristicOptions) => void,
): Promise<CharacteristicOptions> {
  signal.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  const counts = Object.fromEntries(CHARACTERISTIC_FIELDS.map(field => [field, new Map<string, number>()])) as Record<CharacteristicField, Map<string, number>>;
  const condition = buildPopulationFilter({ ...EMPTY_FILTERS, projects });
  const population = condition ? source.where(condition) : source;
  const seenVehicles = new Set<string>();
  const seenCursors = new Set<string>();
  const pending = new Set<Promise<void>>();
  let failed = false;
  let failure: unknown;
  const fail = (error: unknown) => {
    if (!failed) { failed = true; failure = error; }
    controller.abort();
  };
  const check = () => { if (failed) throw failure; signal.throwIfAborted(); };
  const snapshot = () => Object.fromEntries(CHARACTERISTIC_FIELDS.map(field => [field,
    [...counts[field]].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value)),
  ])) as CharacteristicOptions;
  let cursor: string | undefined;
  try {
    do {
      check();
      const page = await population.fetchPage({ $select: ["pkLink"], $pageSize: CHOICE_PAGE_SIZE, $nextPageToken: cursor, $snapshot: true });
      check();
      const unique = page.data.filter(record => {
        if (!record.pkLink || seenVehicles.has(record.pkLink)) return false;
        seenVehicles.add(record.pkLink);
        return true;
      });
      if (unique.length) {
        const loadBatch = async () => {
          const matches = await loadVehiclesForPage(vehicles, unique, controller.signal, ["title", ...CHARACTERISTIC_FIELDS], CHOICE_PAGE_SIZE);
          check();
          for (const vehicle of matches.values()) for (const field of CHARACTERISTIC_FIELDS) {
            const value = vehicle[field] === "" ? EMPTY_STRING_CHOICE : vehicle[field] ?? "";
            counts[field].set(value, (counts[field].get(value) ?? 0) + 1);
          }
          onProgress?.(snapshot());
        };
        const task: Promise<void> = loadBatch().catch(fail).finally(() => { pending.delete(task); });
        pending.add(task);
      }
      cursor = page.nextPageToken;
      if (cursor && seenCursors.has(cursor)) throw new Error("Characteristic choices returned a repeated page token. Retry choices.");
      if (cursor) seenCursors.add(cursor);
      if (pending.size >= CHOICE_CONCURRENCY) { await Promise.race(pending); check(); }
    } while (cursor);
    await Promise.all(pending);
    check();
    return snapshot();
  } catch (error) {
    fail(error);
    await Promise.all(pending);
    throw failure;
  } finally {
    signal.removeEventListener("abort", abort);
    controller.abort();
  }
}

/** Widget-session cache: only complete results, isolated by both object sets and project selection. */
export function createCharacteristicOptionsLoader(now: () => number = Date.now) {
  type Entry = { source: PopulationSource; vehicles: VehicleSource; key: string; expires: number; value: CharacteristicOptions };
  let entries: Entry[] = [];
  const projectKey = (projects: string[]) => JSON.stringify([...new Set(projects)].sort());
  const invalidate = (source: PopulationSource, vehicles: VehicleSource, projects: string[]) => {
    const key = projectKey(projects);
    entries = entries.filter(entry => entry.source !== source || entry.vehicles !== vehicles || entry.key !== key);
  };
  return {
    invalidate,
    async load(source: PopulationSource, vehicles: VehicleSource, projects: string[], signal: AbortSignal,
      onProgress?: (options: CharacteristicOptions) => void): Promise<CharacteristicOptions> {
      signal.throwIfAborted();
      const key = projectKey(projects);
      entries = entries.filter(entry => entry.expires > now());
      const cached = entries.find(entry => entry.source === source && entry.vehicles === vehicles && entry.key === key);
      if (cached) return cached.value;
      const value = await loadCharacteristicOptions(source, vehicles, projects, signal, onProgress);
      signal.throwIfAborted();
      invalidate(source, vehicles, projects);
      entries.push({ source, vehicles, key, expires: now() + CHOICE_CACHE_TTL_MS, value });
      entries = entries.slice(-8);
      return value;
    },
  };
}

/** Fetch one requested page in vehicle and project order. */
export async function loadPopulationPage(
  source: PopulationSource, filters: PopulationFilters, cursor: string | undefined, signal: AbortSignal,
  vehicleSource?: VehicleSource,
): Promise<CommissioningPage> {
  signal.throwIfAborted();
  const population = await filteredPopulation(source, filters, signal, vehicleSource);
  const page = await population.fetchPage({
    $select: [...PROJECT_FIELDS],
    $pageSize: PAGE_SIZE,
    $nextPageToken: cursor,
    $orderBy: { vin: "asc", projectConecned: "asc", pk: "asc" },
    $snapshot: true,
  });
  signal.throwIfAborted();
  if (cursor && page.nextPageToken === cursor) throw new Error("Population query returned a repeated page token. Reload the results.");
  const vehicles = vehicleSource ? await loadVehiclesForPage(vehicleSource, page.data, signal) : undefined;
  signal.throwIfAborted();
  return normalizeProjectPage(page, vehicles);
}

function combineOptions(groups: Array<{ value: string | null | undefined; count: number }>, normalize = (value: string) => value): FilterOption[] {
  const options = new Map<string, number>();
  for (const group of groups) {
    const value = group.value === "" ? EMPTY_STRING_CHOICE : normalize(group.value ?? "");
    options.set(value, (options.get(value) ?? 0) + group.count);
  }
  return [...options].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value));
}

// Resolve exact stored spellings without loading records or requiring regex indexing.
// Share concurrent lookups, but do not cache completed results across edits/refreshes.
const pendingStatusLookups = new WeakMap<PopulationSource, Promise<string[]>>();
async function loadStoredStatuses(source: PopulationSource): Promise<string[]> {
  let pending = pendingStatusLookups.get(source);
  if (!pending) {
    pending = source.aggregate({
      $select: { $count: "unordered" },
      $groupBy: { status: { $exact: { $limit: FACET_LIMIT, $includeNullValue: true } } },
    }).then(groups => {
      if (groups.length >= FACET_LIMIT) throw new Error("Too many distinct statuses to safely match variants.");
      return groups.flatMap(group => group.$group.status ? [group.$group.status] : []);
    }).finally(() => pendingStatusLookups.delete(source));
    pendingStatusLookups.set(source, pending);
  }
  return pending;
}

/** Project choices span the bound population; status counts use selected projects, independent of table pages. */
export async function loadPopulationOptions(source: PopulationSource, signal: AbortSignal, selectedProjects: string[] = []): Promise<PopulationOptions> {
  signal.throwIfAborted();
  const condition = buildPopulationFilter({ ...EMPTY_FILTERS, projects: selectedProjects });
  const statusSource = condition ? source.where(condition) : source;
  const [projects, statuses] = await Promise.all([
    source.aggregate({
      $select: { $count: "unordered" },
      $groupBy: { projectConecned: { $exact: { $limit: FACET_LIMIT, $includeNullValue: true } } },
    }),
    statusSource.aggregate({
      $select: { $count: "unordered" },
      $groupBy: { status: { $exact: { $limit: FACET_LIMIT, $includeNullValue: true } } },
    }),
  ]);
  signal.throwIfAborted();
  return {
    projects: combineOptions(projects.map(group => ({ value: group.$group.projectConecned, count: group.$count }))),
    statuses: combineOptions(statuses.map(group => ({ value: group.$group.status, count: group.$count })), normalizeStatus)
      .sort((a, b) => compareStatuses(a.value, b.value)),
    statusVariants: statuses.flatMap(group => group.$group.status ? [group.$group.status] : []),
    limited: projects.length >= FACET_LIMIT || statuses.length >= FACET_LIMIT,
  };
}

/** Totals are computed by Foundry without loading the matching records. */
export async function loadPopulationCounts(
  source: PopulationSource, filters: PopulationFilters, signal: AbortSignal,
  vehicleSource?: VehicleSource,
): Promise<PopulationCounts> {
  signal.throwIfAborted();
  const population = await filteredPopulation(source, filters, signal, vehicleSource);
  const result = await population.aggregate({
    $select: { $count: "unordered", "pkLink:exactDistinct": "unordered" },
  });
  signal.throwIfAborted();
  return { associations: result.$count, vehicles: result.pkLink.exactDistinct };
}

export function changedDates(base: CommissioningDates, current: CommissioningDates): DateField[] {
  return DATE_FIELDS.filter(field => base[field] !== current[field]);
}

export function editDateDraft(
  drafts: ReadonlyMap<string, DateDraft>, row: CommissioningRow, field: DateField, value: string | null,
): Map<string, DateDraft> {
  const next = new Map(drafts);
  const existing = drafts.get(row.key);
  const base = existing?.base ?? row;
  const dates = { ...(existing?.dates ?? base.dates), [field]: value || null };
  const draft = { ...existing, base, dates };
  if (changedProjectFields(draft).length) next.set(row.key, draft);
  else next.delete(row.key);
  return next;
}

export function projectValues(draft: DateDraft): CommissioningRow {
  return { ...draft.base, dates: draft.dates, status: draft.status ?? draft.base.status,
    operational: draft.operational === undefined ? draft.base.operational : draft.operational };
}

export function changedProjectFields(draft: DateDraft): string[] {
  const current = projectValues(draft);
  return [...changedDates(draft.base.dates, current.dates),
    ...(current.status !== draft.base.status ? ["status"] : []),
    ...(current.operational !== draft.base.operational ? ["_Operationnal"] : [])];
}

export function editStatusDraft(
  drafts: ReadonlyMap<string, DateDraft>, row: CommissioningRow, changes: { status?: string; operational?: string | null },
): Map<string, DateDraft> {
  const next = new Map(drafts);
  const existing = drafts.get(row.key) ?? { base: row, dates: row.dates };
  const current = projectValues(existing);
  const status = changes.status ?? current.status;
  const operational = !isFunctionalPartial(status) ? null
    : changes.operational !== undefined ? changes.operational : current.operational;
  const draft = { ...existing, status, operational };
  if (changedProjectFields(draft).length) next.set(row.key, draft);
  else next.delete(row.key);
  return next;
}

export function editCommentDraft(
  drafts: ReadonlyMap<string, CommentDraft>, row: CommissioningRow, base: string | null, value: string,
): Map<string, CommentDraft> {
  const next = new Map(drafts);
  const existing = drafts.get(row.vehicleKey);
  const original = existing ? existing.base : base;
  const normalized = value === "" ? null : value;
  if (normalized === original) next.delete(row.vehicleKey);
  else next.set(row.vehicleKey, { row, base: original, value: normalized });
  return next;
}

/** Comment-only edits stay independent of legacy project dates and percentages. */
export function validateProjectDraft(draft: DateDraft, today: string): DateErrors & { status?: string; operational?: string } {
  const current = projectValues(draft);
  const changed = changedProjectFields(draft);
  const errors: DateErrors & { status?: string; operational?: string } = changed.length ? validateDates(current.dates, today) : {};
  if (changed.includes("status") && !current.status.trim()) errors.status = "Select a project status.";
  if ((changed.includes("status") || changed.includes("_Operationnal")) && isFunctionalPartial(current.status)
    && !OPERATIONAL_VALUES.some(value => value === current.operational)) {
    errors.operational = "Select 25%, 50%, or 75%.";
  }
  return errors;
}

export async function loadVehicleComment(source: VehicleSource, vehicleKey: string, signal: AbortSignal): Promise<string | null> {
  if (!vehicleKey) throw new Error("The association has no linked vehicle.");
  signal.throwIfAborted();
  const page = await source.where({ title: { $eq: vehicleKey } }).fetchPage({ $select: ["title", "historic"], $pageSize: 2 });
  signal.throwIfAborted();
  if (page.data.length !== 1 || page.nextPageToken) throw new Error("Expected exactly one linked vehicle for this comment.");
  return page.data[0].historic ?? null;
}

export function buildSaveOperations(
  projects: ReadonlyMap<string, DateDraft>, comments: ReadonlyMap<string, CommentDraft>,
  projections: readonly ProjectionDraft[] = [],
): SaveOperation[] {
  const operations: SaveOperation[] = [];
  for (const draft of projects.values()) {
    const changedFields = changedProjectFields(draft);
    if (!changedFields.length) continue;
    const row = projectValues(draft);
    const parameters: CommissioningUpdate = { project: row.key, changedFields };
    for (const field of DATE_FIELDS) if (changedFields.includes(field) && row.dates[field] !== null) parameters[field] = row.dates[field]!;
    if (changedFields.includes("status")) parameters.status = row.status;
    if (changedFields.includes("_Operationnal") && row.operational !== null) parameters.operational = row.operational;
    operations.push({ kind: "project", row, parameters });
  }
  for (const [vehicleKey, draft] of comments) {
    if (draft.base === draft.value) continue;
    if (!vehicleKey || draft.row.vehicleKey !== vehicleKey) throw new Error("A comment draft has no valid vehicle reference.");
    const parameters: CommissioningUpdate = { project: draft.row.key, changedFields: ["historic"] };
    if (draft.value !== null) parameters.historic = draft.value;
    operations.push({ kind: "comment", row: draft.row, parameters });
  }
  // Save current-status edits first so they cannot close a newly added projection in this batch.
  // Release removed ranges before applying edits or additions that reuse their dates.
  const orderedProjections = [...projections].sort((a, b) => Number(Boolean(b.removed)) - Number(Boolean(a.removed)));
  for (const { id, row, status, operational, startDate, endDate, projectionKey, removed } of orderedProjections) {
    if (removed) {
      if (!projectionKey) continue;
      operations.push({ kind: "projectionDelete", id, row, parameters: { project: row.key, projection: projectionKey } });
      continue;
    }
    const parameters = { project: row.key, status, startDate, endDate,
      operational: isFunctionalPartial(status) ? operational : "", currentUser: "" };
    operations.push(projectionKey
      ? { kind: "projectionEdit", id, row, parameters: { ...parameters, projection: projectionKey } }
      : { kind: "projection", id, row, parameters });
  }
  return operations;
}

/** Serial execution also avoids concurrent edits to the same vehicle's status array. No automatic retries. */
export async function saveCommissioningChanges(
  operations: readonly SaveOperation[], apply: (operation: SaveOperation) => Promise<unknown>,
  onProgress?: (completed: number) => void,
): Promise<{ succeeded: SaveOperation[]; failed: SaveFailure[] }> {
  const succeeded: SaveOperation[] = [];
  const failed: SaveFailure[] = [];
  for (const operation of operations) {
    try {
      await apply(operation);
      succeeded.push(operation);
    } catch (error) {
      failed.push({ operation, message: error instanceof Error ? error.message : "The update could not be confirmed. Check Foundry before retrying." });
    }
    onProgress?.(succeeded.length + failed.length);
  }
  return { succeeded, failed };
}


