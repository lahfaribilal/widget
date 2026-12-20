import { createRoot } from "react-dom/client";
import {
  deleteProjectedStatus, editnProjectedStatus, modifyVmVehicleManagementByProject, updateVehicleCommissioning,
  VmVehiclesProjectHistorization, VmVehicleProjectionByProject, VmswAndHwConfiguration,
} from "@custom-widget/sdk";
import { FoundryWidget, useFoundryWidgetContext } from "@osdk/widget.client-react";
import MainConfig from "./main.config.js";
import { client } from "./client.js";
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  DATE_LABELS, EMPTY_FILTERS, PAGE_SIZE, assessCommissioning, changedDates, dateFromDay,
  dayNumber, editDateDraft, formatDate, loadPopulationPage, loadPopulationOptions,
  consolidateStatusHistory, loadStatusHistory, type StatusHistoryRecord, type StatusHistorySource,
  layoutStatusSegments, statusBoundaryDate, STATUS_MARKER_WIDTH,
  undoProjectionRemoval, applyProjectionDrafts, loadProjectionKey, projectionFieldsFromHistory, type ProjectionSource, validateProjection, type ProjectionDraft, type ProjectionFields,
  loadPopulationCounts, localToday, populationFilterKey, IDENTIFIER_LABELS, vehicleIdentifierText,
  CHARACTERISTIC_FIELDS, CHARACTERISTIC_LABELS, createCharacteristicOptionsLoader, type CharacteristicOptions,
  buildSaveOperations, changedProjectFields, editCommentDraft, editStatusDraft, isFunctionalPartial,
  STATUS_ORDER, normalizeStatus, compareStatuses, expandStatusValues, loadVehicleComment, OPERATIONAL_VALUES, projectValues, saveCommissioningChanges,
  SHARED_FILTER_FIELDS, sharedFilterValues, sameSelection, syncSharedFilters,
  readSharedFilterState, filtersFromSharedState, patchSharedFilterState, additionalSharedChoiceState, filterValueLabel, loadSharedUsageOptions, type UsageSource,
  type SharedFilters, type SharedFilterField,
  validateProjectDraft, type CommentDraft, type SaveFailure,
  type CommissioningDates, type CommissioningRow, type DateDraft,
  type DateField, type FilterOption, type PopulationFilters, type PopulationSource,
  type PopulationCounts, type PopulationOptions, type VehicleSource, type VehicleIdentifier,
} from "./services/commissioning.js";
import { resolveScope as resolveSharedChoiceScope, parseState as parseChoiceState, LINKS, type Scope as SharedChoiceScope } from "./services/shared-filter-scope.js";
import "./widget.css";

interface WidgetProps {
  source?: PopulationSource;
  choiceSource?: PopulationSource;
  choiceVehicleSource?: VehicleSource;
  usageChoiceVehicles?: VehicleSource;
  choiceScopeError?: string;
  choiceScopeLoading?: boolean;
  onRetryChoiceScope?: () => void;
  sharedStateReference?: string;
  onFiltersChange?: (previous: PopulationFilters, next: PopulationFilters) => void;
  vehicleSource?: VehicleSource;
  usageSource?: UsageSource;
  statusHistorySource?: StatusHistorySource;
  projectionSource?: ProjectionSource;
  hostError?: string;
  sharedFilters?: SharedFilters;
  vehicleIdentifierReference?: string;
  unfinishedOnlyReference?: boolean;
  onVehicleIdentifierChange?: (value: VehicleIdentifier) => void;
  onUnfinishedOnlyChange?: (value: boolean) => void;
  onSharedFilterChange?: (field: SharedFilterField, values: string[]) => void;
  onOpenVehicle?: (row: CommissioningRow) => void;
  onCommissioningSaved?: () => void;
}

const NO_OPTIONS: FilterOption[] = [];

function FilterMenu({ label, allLabel = `All ${label.toLowerCase()}`, options, selected, loading, onChange, countUnit, appearance, sortValues }: {
  label: string;
  allLabel?: string;
  options: FilterOption[];
  selected: string[];
  loading: boolean;
  onChange: (values: string[]) => void;
  countUnit?: string;
  appearance?: (value: string) => string;
  sortValues?: (left: string, right: string) => number;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const values = useMemo(() => {
    const available = new Map<string, number | undefined>(options.map(option => [option.value, option.count]));
    for (const value of selected) if (!available.has(value)) available.set(value, countUnit ? 0 : undefined);
    return [...available].sort(([a], [b]) => sortValues ? sortValues(a, b) : a.localeCompare(b));
  }, [options, selected, countUnit, sortValues]);
  const matches = values.filter(([value]) => filterValueLabel(value).toLowerCase().includes(query.trim().toLowerCase()));
  // Identity fields can have thousands of values. Keep selections visible and search the rest.
  const shown = sortValues ? matches : [...matches.filter(([value]) => selected.includes(value)),
    ...matches.filter(([value]) => !selected.includes(value)).slice(0, 100)];
  return (
    <div className="filter-field">
      <span className="field-label">{label}</span>
      <details className="filter-menu" onToggle={event => setOpen(event.currentTarget.open)}>
        <summary aria-busy={loading} className={selected.length ? "has-selection" : undefined}>
          <span><span className="sr-only">{label} · </span>{selected.length ? `${selected.length} selected` : loading ? "Loading choices…" : allLabel}</span>
          <span className="chevron" aria-hidden="true" />
        </summary>
        {open && <div className="filter-options" role="group" aria-label={label}>
          <button type="button" className="text-button" disabled={!selected.length} onClick={() => onChange([])}>Clear selection</button>
          {values.length > 15 && <span className="search-control"><input type="search" aria-label={`Search ${label} options`}
            placeholder="Search options…" value={query} onChange={event => setQuery(event.target.value)} /></span>}
          {!values.length && <p>{loading ? "Loading choices…" : "No values available"}</p>}
          {values.length > 0 && !matches.length && <p>No matching options</p>}
          {shown.map(([value, count]) => (
            <label key={value}>
              <input type="checkbox" checked={selected.includes(value)} onChange={event => {
                onChange(event.target.checked ? [...selected, value] : selected.filter(item => item !== value));
              }} />
              {appearance && <i className={`status-swatch ${appearance(value)}`} aria-hidden="true" />}
              <span className="option-label">{filterValueLabel(value)}</span>
              {countUnit && count !== undefined && <span className="filter-option-count" aria-label={`${count} ${countUnit}`} title={`${count} ${countUnit}`}>{count.toLocaleString()}</span>}
            </label>
          ))}
          {shown.length < matches.length && <p>Search to find more options. Showing {shown.length} of {matches.length}.</p>}
          {countUnit && <p>Counts show {countUnit} in the selected projects.</p>}
        </div>}
      </details>
    </div>
  );
}

function DateCell({ field, value, changed, error, context, today, onChange }: {
  field: DateField;
  value: string | null;
  changed: boolean;
  error?: string;
  context: string;
  today: string;
  onChange: (value: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const display = useRef<HTMLButtonElement>(null);
  const errorId = useId();
  useEffect(() => { if (editing) input.current?.focus(); }, [editing]);

  return (
    <td className={`date-cell${changed ? " changed" : ""}${error ? " has-error" : ""}`}>
      {editing ? (
        <div className="date-editor" onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setEditing(false);
        }}>
          <input ref={input} type="date" value={dayNumber(value) === null ? "" : value!}
            aria-label={`${DATE_LABELS[field]} for ${context}`}
            aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
            max={field.endsWith("Real") ? today : undefined}
            onChange={event => onChange(event.target.value || null)}
            onKeyDown={event => {
              if (event.key === "Escape" || event.key === "Enter") {
                event.preventDefault();
                setEditing(false);
                window.requestAnimationFrame(() => display.current?.focus());
              }
            }} />
          <button type="button" className="clear-date" aria-label={`Clear ${DATE_LABELS[field]}`}
            onMouseDown={event => event.preventDefault()} onClick={() => onChange(null)}>×</button>
        </div>
      ) : (
        <button ref={display} type="button" className={`date-display${value ? "" : " empty-date"}`}
          aria-label={`Edit ${DATE_LABELS[field]} for ${context}, ${formatDate(value)}`}
          aria-describedby={error ? errorId : undefined}
          onClick={() => setEditing(true)}>
          <span>{value ? formatDate(value) : "—"}</span><span className="edit-mark" aria-hidden="true" />
        </button>
      )}
      {error && <span id={errorId} className="field-error">{error}</span>}
    </td>
  );
}

function ProjectionEditor({ context, history, initial, onApply, onRemove, onClose }: {
  onRemove?: () => void;
  initial?: ProjectionFields;
  context: string;
  history: readonly StatusHistoryRecord[];
  onApply: (fields: ProjectionFields) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const statusInput = useRef<HTMLSelectElement>(null);
  const titleId = useId();
  const errorId = useId();
  const [fields, setFields] = useState<ProjectionFields>(initial ?? { status: "", startDate: "", endDate: "", operational: "" });
  const [error, setError] = useState<ReturnType<typeof validateProjection>>();
  const partial = isFunctionalPartial(fields.status);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element.showModal();
    statusInput.current?.focus();
    return () => {
      element.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  function edit(field: keyof ProjectionFields, value: string) {
    setFields(previous => ({ ...previous, [field]: value,
      ...(field === "status" && !isFunctionalPartial(value) ? { operational: "" } : {}),
    }));
    setError(undefined);
  }

  function apply() {
    const issue = validateProjection(fields, history);
    if (issue) {
      setError(issue);
      dialog.current?.querySelector<HTMLElement>(`[name="${issue.field}"]`)?.focus();
      return;
    }
    onApply(fields);
  }

  return (
    <dialog ref={dialog} className="projection-dialog" aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <header><h3 id={titleId}>{initial ? "Edit" : "Add"} projected status</h3><p>{context}</p></header>
      <form className="projection-form" noValidate onSubmit={event => event.preventDefault()}>
        <div className="projection-fields">
          <label className="projection-wide-field">Status
            <select ref={statusInput} name="status" value={fields.status}
              aria-invalid={error?.field === "status"} aria-describedby={error?.field === "status" ? errorId : undefined}
              onChange={event => edit("status", event.target.value)} required>
              <option value="">Select status</option>
              {STATUS_ORDER.map(status => <option key={status}>{status}</option>)}
            </select>
          </label>
          {(["startDate", "endDate"] as const).map(field => (
            <label key={field}>{field === "startDate" ? "Start date" : "End date"}
              <input type="date" name={field} value={fields[field]}
                aria-invalid={error?.field === field} aria-describedby={error?.field === field ? errorId : undefined}
                onChange={event => edit(field, event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter") { event.preventDefault(); apply(); }
                }} required />
            </label>
          ))}
          {partial && <label className="projection-wide-field">% Operational
            <select name="operational" value={fields.operational}
              aria-invalid={error?.field === "operational"} aria-describedby={error?.field === "operational" ? errorId : undefined}
              onChange={event => edit("operational", event.target.value)} required>
              <option value="">Select percentage</option>
              {OPERATIONAL_VALUES.map(value => <option key={value}>{value}</option>)}
            </select>
          </label>}
        </div>
        <p className="projection-note">Both dates are included. Apply previews the projection. Save changes confirms it.</p>
        {error && <p className="projection-error" id={errorId} role="alert">{error.message}</p>}
        <footer className="projection-actions">
          {onRemove && <button type="button" className="projection-remove" onClick={onRemove}>Remove projection</button>}
          <button type="button" className="outline-button" onClick={onClose}>Cancel</button>
          <button type="button" className="primary-button" onClick={apply}>Apply</button>
        </footer>
      </form>
    </dialog>
  );
}

function Timeline({ row, dates, today, source, projectionSource, projectionDrafts, onApplyProjection, onRemoveProjection, onUndoRemoval }: {
  projectionSource?: ProjectionSource;
  row: CommissioningRow; dates: CommissioningDates; today: string; source?: StatusHistorySource;
  projectionDrafts: readonly ProjectionDraft[];
  onApplyProjection: (fields: ProjectionFields, target?: ProjectionDraft) => void;
  onRemoveProjection: (target: ProjectionDraft) => void;
  onUndoRemoval: (id: number) => void;
}) {
  const titleId = useId();
  const markerDetailsId = useId();
  const addProjectionButton = useRef<HTMLButtonElement>(null);
  const statusLane = useRef<HTMLDivElement>(null);
  const [laneWidth, setLaneWidth] = useState(0);
  const [selectedMarker, setSelectedMarker] = useState<number>();
  const [projectionOpen, setProjectionOpen] = useState(false);
  const [editingProjection, setEditingProjection] = useState<ProjectionDraft>();
  const [projectionLoading, setProjectionLoading] = useState(false);
  const [projectionError, setProjectionError] = useState("");
  const projectionRequest = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => projectionRequest.current?.abort(), []);
  const [history, setHistory] = useState<StatusHistoryRecord[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const lane = statusLane.current;
    if (!lane) return;
    const updateWidth = () => setLaneWidth(lane.clientWidth);
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(lane);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    loadStatusHistory(source, row.key, controller.signal).then(records => {
      if (!controller.signal.aborted) setHistory(records);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [source, row.key, attempt]);

  const assessment = assessCommissioning(dates, today);
  const historyWithDrafts = useMemo(() => applyProjectionDrafts(history ?? [], projectionDrafts), [history, projectionDrafts]);
  const projectionPeriods = historyWithDrafts.flatMap(record => {
    const fields = projectionFieldsFromHistory(record);
    return fields ? [{ record, fields }] : [];
  });

  async function openProjection(record: StatusHistoryRecord, fields: ProjectionFields) {
    setProjectionError("");
    const draft = projectionDrafts.find(item => item.id === record.draftId);
    if (draft) {
      setEditingProjection(draft);
      setProjectionOpen(true);
      return;
    }
    if (!projectionSource || !record.$primaryKey) {
      setProjectionError("The projection reference is unavailable. Reload the timeline and try again.");
      return;
    }
    const controller = new AbortController();
    projectionRequest.current?.abort();
    projectionRequest.current = controller;
    setProjectionLoading(true);
    try {
      const projectionKey = await loadProjectionKey(projectionSource, row.key, record.$primaryKey, controller.signal);
      setEditingProjection({ ...fields, id: 0, row, projectionKey, historyKey: record.$primaryKey, base: fields });
      setProjectionOpen(true);
    } catch (error) {
      if (!controller.signal.aborted) setProjectionError(error instanceof Error ? error.message : "The projection could not be loaded.");
    } finally {
      if (!controller.signal.aborted) setProjectionLoading(false);
    }
  }
  const segments = useMemo(() => consolidateStatusHistory(historyWithDrafts, dates, today), [historyWithDrafts, dates, today]);
  const points = [...Object.values(dates), today].map(dayNumber).filter((value): value is number => value !== null)
    .concat(segments.flatMap(segment => [Math.floor(segment.start), Math.ceil(segment.end)]));
  const earliest = Math.min(...points);
  const latest = Math.max(...points);
  const padding = Math.max(2, Math.ceil((latest - earliest) * 0.08));
  const start = earliest - padding;
  const span = latest - earliest + padding * 2;
  const { bars, markers } = useMemo(() => layoutStatusSegments(segments, start, span, laneWidth), [segments, start, span, laneWidth]);
  const activeMarker = markers.find(marker => marker.segments[0]?.start === selectedMarker);
  const position = (day: number) => (day - start) / span * 100 + "%";
  const width = (first: number, last: number) => (last - first) / span * 100 + "%";
  const todayPosition = position(dayNumber(today)!);
  const ticks = Array.from({ length: 5 }, (_, index) => start + Math.round(span * index / 4));
  const theoryStart = dayNumber(dates.comInTheory);
  const theoryEnd = dayNumber(dates.comOutTheory);
  const theoryError = assessment.errors.comInTheory || assessment.errors.comOutTheory;
  const actualError = assessment.errors.comInReal || assessment.errors.comOutReal;
  const loading = Boolean(source) && !history && !failed;

  function dateRange(first: string | null, last: string | null, missing: string) {
    if (!first) return last ? "End " + formatDate(last) : missing;
    if (!last) return "Start " + formatDate(first);
    return first === last ? formatDate(first)
      : formatDate(first, first.slice(0, 4) !== last.slice(0, 4)) + " – " + formatDate(last);
  }

  const actualRange = assessment.phase === "Ongoing" ? formatDate(dates.comInReal) + " to Today"
    : dateRange(dates.comInReal, dates.comOutReal, "Real dates pending");
  const periodLabel = (from: number, to: number) =>
    dateRange(dateFromDay(Math.floor(from)), dateFromDay(Math.ceil(to) - 1), "");
  function periodDetail(from: number, to: number, projected: boolean) {
    if (projected || (Number.isInteger(from) && Number.isInteger(to))) return periodLabel(from, to);
    const first = statusBoundaryDate(from);
    const last = statusBoundaryDate(to);
    const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const startDate = formatDate(dateFromDay(Math.floor(from)));
    const endDate = Math.floor(from) === Math.floor(to) ? "" : formatDate(dateFromDay(Math.floor(to))) + " ";
    return startDate + " · " + clock.format(first) + "–" + endDate + clock.format(last);
  }

  return (
    <section className="timeline-detail" aria-labelledby={titleId}>
      <div className="timeline-panel">
        <header className="timeline-heading">
          <div><h3 id={titleId}>Commissioning timeline</h3><span className="project-label">{row.project || "Unspecified project"}</span></div>
          <button ref={addProjectionButton} type="button" className="outline-button" disabled={!history || projectionLoading} onClick={() => { setEditingProjection(undefined); setProjectionOpen(true); }}>+ Add projected status</button>
        </header>
        <time className="sr-only" dateTime={today}>Today, {formatDate(today)}</time>
        <div className="timeline-chart" aria-busy={loading}>
          <div className="timeline-axis" aria-hidden="true">
            <span className="timeline-today-tag" style={{ "--today-position": todayPosition } as CSSProperties}>
              Today · {formatDate(today, false)}
            </span>
            {ticks.map((tick, index) => <span key={tick} className="timeline-tick" data-index={index}
              style={{ left: position(tick) }}>{formatDate(dateFromDay(tick), false)}</span>)}
          </div>
          <div className="timeline-grid" aria-hidden="true">
            {ticks.map(tick => <i key={tick} className="timeline-gridline" style={{ left: position(tick) }} />)}
            <i className="timeline-today-line" style={{ left: todayPosition }} />
          </div>
          <div className="timeline-lane-info theory">
            <strong>Theory</strong>
            <span className={theoryError ? "timeline-error" : undefined}>{theoryError || dateRange(dates.comInTheory, dates.comOutTheory, "Theory dates missing")}</span>
          </div>
          <div className="timeline-lane theory" aria-hidden="true">
            {!theoryError && theoryStart !== null && theoryEnd !== null && theoryEnd > theoryStart &&
              <i className="timeline-bar" style={{ left: position(theoryStart), width: width(theoryStart, theoryEnd) }} />}
            {theoryStart !== null && theoryStart !== theoryEnd && <i className="timeline-endpoint" style={{ left: position(theoryStart) }} />}
            {theoryEnd !== null && <i className="timeline-endpoint" style={{ left: position(theoryEnd) }} />}
          </div>
          <div className="timeline-lane-info status">
            <strong>Real / projected</strong>
            <span className={actualError ? "timeline-error" : undefined}>{actualError || actualRange}</span>
          </div>
          <div className="timeline-lane status" ref={statusLane}>
            {bars.map(segment => (
              <div key={segment.start} className={`timeline-segment status-colors ${statusAppearance(segment.status)}${segment.projected ? " projected" : ""}${segment.draft ? " draft-status" : ""}`}
                aria-hidden="true" title={segment.status + " · " + periodLabel(segment.start, segment.end) + (segment.draft ? " · Draft" : "")}
                style={{ left: position(segment.start), width: width(segment.start, segment.end) }}>
                <span>{segment.status.replace(/^Commissioning Phase /, "Phase ")}</span>
              </div>
            ))}
            {markers.map(marker => {
              const first = marker.segments[0]!;
              const last = marker.segments[marker.segments.length - 1]!;
              const count = marker.segments.length;
              const open = marker === activeMarker;
              const label = count === 1 ? "1 short status" : count + " short statuses";
              return (
                <button type="button" key={first.start} className="timeline-short-marker"
                  style={{ left: marker.left, width: STATUS_MARKER_WIDTH }}
                  aria-label={(open ? "Hide " : "Show ") + label + " · " + periodLabel(first.start, last.end)}
                  aria-controls={markerDetailsId} aria-expanded={open}
                  onClick={() => setSelectedMarker(open ? undefined : first.start)}>
                  {marker.segments.slice(0, 2).map(segment => (
                    <i key={segment.start} className={`timeline-marker-swatch status-colors ${statusAppearance(segment.status)}${segment.projected ? " projected" : ""}`}
                      aria-hidden="true" />
                  ))}
                  <span aria-hidden="true">{count > 99 ? "99+" : count}</span>
                </button>
              );
            })}
          </div>
        </div>
        {segments.length > 0 && <>
          <div className="timeline-legend" aria-hidden="true">
            <span><i className="timeline-swatch status-colors purple2" /> Recorded</span>
            <span><i className="timeline-swatch status-colors purple5 projected" /> Projected</span>
          </div>
          <ul className="timeline-periods" aria-label="Consolidated status periods">
            {segments.filter(segment => !segment.projected).map(segment => (
              <li key={segment.start} className={"status-colors " + statusAppearance(segment.status)}>
                <i className={"timeline-swatch" + (segment.projected ? " projected" : "")} aria-hidden="true" />
                <strong>{segment.projected ? "Projected · " : ""}{segment.status}{segment.operational ? ` · ${segment.operational}` : ""}</strong>
                <span>{periodLabel(segment.start, segment.end)}</span>
                {segment.draft && <span className="timeline-draft-caption">Draft</span>}
              </li>
            ))}
            {projectionPeriods.map(({ record, fields }, index) => (
              <li key={record.$primaryKey ?? `draft-${record.draftId ?? index}`} className={"status-colors " + statusAppearance(fields.status)}>
                <i className="timeline-swatch projected" aria-hidden="true" />
                <button type="button" className="timeline-projection-edit" disabled={projectionLoading}
                  onClick={() => void openProjection(record, fields)}
                  aria-label={`Edit projected ${fields.status}, ${formatDate(fields.startDate)} to ${formatDate(fields.endDate)}`}>
                  <strong>{fields.status}{fields.operational ? ` · ${fields.operational}` : ""}</strong><span aria-hidden="true">✎</span>
                </button>
                <span>{formatDate(fields.startDate)} – {formatDate(fields.endDate)}</span>
                {record.draft && <span className="timeline-draft-caption">{projectionDrafts.find(draft => draft.id === record.draftId)?.projectionKey ? "Edited draft" : "Draft"}</span>}
              </li>
            ))}
          </ul>
        </>}
        {projectionDrafts.some(draft => draft.removed) && <ul className="timeline-pending-removals" aria-label="Pending projection removals">
          {projectionDrafts.filter(draft => draft.removed).map(draft => (
            <li key={draft.id}>
              <div><strong>{draft.status}</strong><span>{formatDate(draft.startDate)} – {formatDate(draft.endDate)} · Removal pending Save changes</span></div>
              <button type="button" className="outline-button" onClick={() => {
                const issue = validateProjection(draft, historyWithDrafts);
                if (issue) { setProjectionError(`Cannot undo removal. ${issue.message}`); return; }
                setProjectionError("");
                onUndoRemoval(draft.id);
                addProjectionButton.current?.focus();
              }}>Undo</button>
            </li>
          ))}
        </ul>}
        {projectionLoading && <p className="timeline-message" role="status">Loading projection…</p>}
        {projectionError && <p className="projection-error" role="alert">{projectionError}</p>}
        <div id={markerDetailsId} className="timeline-marker-details" hidden={!activeMarker}>
          {activeMarker && <ol aria-label="Short status periods">
            {activeMarker.segments.map(segment => (
              <li key={segment.start}>
                <strong>{segment.projected ? "Projected · " : ""}{segment.status}{segment.operational ? ` · ${segment.operational}` : ""}</strong>
                <span> · {periodDetail(segment.start, segment.end, segment.projected)}</span>
                {segment.draft && <span className="timeline-draft-caption">Draft</span>}
              </li>
            ))}
          </ol>}
        </div>
        {loading && <p className="timeline-message" role="status">Loading status history…</p>}
        {(failed || !source) && <div className="timeline-message" role="status">
          Status history could not be loaded. {failed && <button type="button" className="text-button" onClick={() => {
            setFailed(false);
            setAttempt(previous => previous + 1);
          }}>Retry</button>}
        </div>}
        {history && !segments.length && <p className="timeline-message">No status periods to display.</p>}
      </div>
      {projectionOpen && <ProjectionEditor context={`${row.vin || row.title_ || row.vehicleId} · ${row.project}`}
        initial={editingProjection}
        onRemove={editingProjection ? () => {
          onRemoveProjection(editingProjection);
          setProjectionError("");
          setProjectionOpen(false);
          requestAnimationFrame(() => addProjectionButton.current?.focus());
        } : undefined}
        history={historyWithDrafts.filter(record => editingProjection?.id
          ? record.draftId !== editingProjection.id
          : !editingProjection?.historyKey || record.$primaryKey !== editingProjection.historyKey)}
        onClose={() => setProjectionOpen(false)} onApply={fields => {
          onApplyProjection(fields, editingProjection);
          setProjectionOpen(false);
        }} />}
    </section>
  );
}


const STATUS_APPEARANCE = new Map([
  ["customer usage", "green"],
  ["functional partial", "orange"],
  ["blocking point", "red"],
  ["workshop activities", "brown"],
  ["in transit/shipment", "blue"],
  ["shipment", "blue"],
  ["flying test", "teal"],
  ["update xcu", "navy"],
  ["commissioning phase 1", "purple1"],
  ["commissioning phase 2", "purple2"],
  ["commissioning phase 3", "purple3"],
  ["commissioning phase 4", "purple4"],
  ["commissioning phase 5", "purple5"],
  ["general assembly", "bluegray"],
  ["scrapped", "charcoal"],
]);

function statusAppearance(status: string): string {
  return STATUS_APPEARANCE.get(status.trim().toLowerCase().replace(/\s*\/\s*/g, "/")) ?? "neutral";
}

function durationText(value: number | null): string {
  return value === null ? "—" : `${value} d`;
}

function VehicleDetailsDrawer({ row, draft, sharedCommentEdited, onClose, onOpenVehicle }: {
  row: CommissioningRow;
  draft?: DateDraft;
  sharedCommentEdited: boolean;
  onClose: () => void;
  onOpenVehicle?: (row: CommissioningRow) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const contextId = useId();
  const values = draft ? projectValues(draft) : row;
  const changes = draft ? changedProjectFields(draft) : [];
  const hasChanges = changes.length > 0 || sharedCommentEdited;
  const missingSoftwareContext = !values.project.trim() || !values.vin.trim();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    // A native modal traps focus and makes the population behind it inert.
    function dismissBackdrop(event: PointerEvent) {
      if (event.target !== element || !event.isPrimary || event.button !== 0) return;
      const bounds = element!.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right
        || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
    }
    element.addEventListener("pointerdown", dismissBackdrop);
    return () => {
      element.removeEventListener("pointerdown", dismissBackdrop);
      element.close();
      document.body.style.overflow = previousOverflow;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [onClose]);

  return (
    <dialog ref={dialog} className="vehicle-drawer" aria-labelledby={titleId} aria-describedby={contextId}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="vehicle-drawer-layout">
        <header className="vehicle-drawer-header">
          <div><span className="drawer-eyebrow">Vehicle Project</span><h2 id={titleId}>Vehicle details</h2></div>
          <button ref={closeButton} type="button" className="drawer-close" aria-label="Close vehicle details" onClick={onClose}>×</button>
        </header>
        <div className="vehicle-drawer-body">
          <section className="drawer-identity" aria-label="Vehicle identity">
            <span className="drawer-eyebrow">Vehicle title</span>
            <h3>{row.title_ || "Title unavailable"}</h3>
            <dl className="drawer-identifiers">
              <div><dt>VIN</dt><dd>{row.vin || "Not available"}</dd></div>
              {row.vehicleId && <div><dt>Vehicle ID</dt><dd>{row.vehicleId}</dd></div>}
              {row.contremarque && <div><dt>Contremarque</dt><dd>{row.contremarque}</dd></div>}
            </dl>
          </section>
          <section className="drawer-section" aria-labelledby={`${titleId}-project`}>
            <div className="drawer-section-heading"><h3 id={`${titleId}-project`}>Project context</h3>{hasChanges && <span className="edited-label">Unsaved changes</span>}</div>
            <p className="drawer-project-name">{row.project || "Unspecified project"}</p>
            <div className="drawer-status-label"><span>Current project status</span>{changes.includes("status") && <span className="drawer-edited">Edited</span>}</div>
            <span className={`status-trigger drawer-status ${statusAppearance(values.status)}`}><i className="status-swatch" aria-hidden="true" />{values.status || "No status"}</span>
            {values.operational !== null && <p className="drawer-operational"><strong>{values.operational}</strong> operational{changes.includes("_Operationnal") && <span className="drawer-edited">Edited</span>}</p>}
          </section>
          <section className="drawer-section" aria-labelledby={`${titleId}-dates`}>
            <div className="drawer-section-heading"><h3 id={`${titleId}-dates`}>Commissioning dates</h3><span>Start → End</span></div>
            {(["Theory", "Real"] as const).map(basis => (
              <div key={basis} className={`drawer-date-group ${basis.toLowerCase()}`}>
                <h4><span className={`basis-label${basis === "Real" ? " real" : ""}`}>{basis}</span></h4>
                <dl className="drawer-dates">
                  {([`comIn${basis}`, `comOut${basis}`] as DateField[]).map((field, index) => (
                    <div key={field} className={changes.includes(field) ? "is-edited" : undefined}>
                      <dt>{index === 0 ? "Start" : "End"}{changes.includes(field) && <span className="drawer-edited">Edited</span>}</dt>
                      <dd className={values.dates[field] ? undefined : "drawer-missing"}>{formatDate(values.dates[field])}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
            <p className="drawer-context-note" id={contextId}>Dates and status are managed independently. Edit them in the table; this view includes your unsaved changes.</p>
            {sharedCommentEdited && <p className="drawer-draft-note">This vehicle also has an unsaved shared comment.</p>}
          </section>
          <section className="drawer-software" aria-labelledby={`${titleId}-software`}>
            <h3 id={`${titleId}-software`}>Software content</h3>
            <p>Continue to the existing Vehicle Project page to configure software content.</p>
            <button type="button" className="outline-button" disabled={!onOpenVehicle || missingSoftwareContext}
              onClick={() => onOpenVehicle?.(values)}>Configure SW content<span aria-hidden="true">↗</span></button>
            {!onOpenVehicle && <small>Vehicle Project navigation is not connected.</small>}
            {onOpenVehicle && missingSoftwareContext && <small>A project name and VIN are required to open software configuration.</small>}
          </section>
        </div>
        <footer className="vehicle-drawer-footer"><span>{hasChanges ? "Your changes remain unsaved." : "Your filters and table position are preserved."}</span><button type="button" className="primary-button" onClick={onClose}>Return to overview</button></footer>
      </div>
    </dialog>
  );
}

interface PageRequest {
  source?: PopulationSource;
  filters: PopulationFilters;
  cursors: Array<string | undefined>;
  index: number;
}

interface PageState {
  request?: PageRequest;
  phase: "waiting" | "loading" | "loaded" | "failed";
  rows: CommissioningRow[];
  nextPageToken?: string;
  error: string;
}

function normalizeVehicleIdentifier(value?: string): VehicleIdentifier {
  return value && Object.prototype.hasOwnProperty.call(IDENTIFIER_LABELS, value) ? value as VehicleIdentifier : "title_";
}

export function CommissioningWidget({ source, choiceSource: inheritedChoiceSource, choiceVehicleSource, usageChoiceVehicles, choiceScopeError, choiceScopeLoading, onRetryChoiceScope, sharedStateReference, onFiltersChange, vehicleSource, usageSource, statusHistorySource, projectionSource, hostError, sharedFilters, onSharedFilterChange, onOpenVehicle,
  vehicleIdentifierReference, unfinishedOnlyReference, onVehicleIdentifierChange, onUnfinishedOnlyChange, onCommissioningSaved }: WidgetProps) {
  const [drafts, setDrafts] = useState(new Map<string, DateDraft>());
  const [projectionDrafts, setProjectionDrafts] = useState<ProjectionDraft[]>([]);
  const nextProjectionId = useRef(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [commentDrafts, setCommentDrafts] = useState(new Map<string, CommentDraft>());
  const [editorRow, setEditorRow] = useState<CommissioningRow>();
  const [detailsRow, setDetailsRow] = useState<CommissioningRow>();
  const closeDetails = useCallback(() => setDetailsRow(undefined), []);
  const editorVehicleKey = editorRow?.vehicleKey;
  const editorClose = useRef<HTMLButtonElement>(null);
  const editorTrigger = useRef<HTMLButtonElement | null>(null);
  const [commentState, setCommentState] = useState<{ key?: string; value: string | null; loading: boolean; error: string }>({ value: null, loading: true, error: "" });
  const [commentRetry, setCommentRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const savingLock = useRef(false);
  const [saveProgress, setSaveProgress] = useState({ completed: 0, total: 0 });
  const [saveFeedback, setSaveFeedback] = useState<{ message: string; failed: SaveFailure[] }>();
  const sharedMode = sharedStateReference !== undefined;
  const choiceSource = sharedMode ? inheritedChoiceSource : inheritedChoiceSource ?? source;
  const choiceVehicles = sharedMode ? choiceVehicleSource : choiceVehicleSource ?? vehicleSource;
  const sharedNotes = useMemo(() => {
    if (sharedStateReference === undefined) return [];
    const state = readSharedFilterState(sharedStateReference);
    const represented = new Set<string>(["project", "status", ...CHARACTERISTIC_FIELDS]);
    const labels: Record<string, string> = { configuration: "Detected configuration", usageDetail: "Fleet / Customer", adasWave: "ADAS Wave" };
    const notes = Object.keys(state.rules).filter(field => !represented.has(field)).map(field => labels[field] ?? field);
    if (state.rules.contremarque?.prefix) notes.push(`Contremarque starts with ${state.rules.contremarque.prefix}`);
    if (state.rules.usageType || state.rules.usageDetail) {
      const usage = state.usage as { mode?: string; date?: string } | undefined;
      notes.push(usage?.mode === "date" ? `Usage at ${usage.date} · 00:00 UTC` : "Current usage");
    }
    return notes;
  }, [sharedStateReference]);
  const [filters, commitFilters] = useState(() => sharedMode
    ? filtersFromSharedState(readSharedFilterState(sharedStateReference), unfinishedOnlyReference ?? false)
    : syncSharedFilters({ ...EMPTY_FILTERS, unfinishedOnly: unfinishedOnlyReference ?? false }, {}, sharedFilters ?? {}));
  useEffect(() => {
    if (sharedStateReference === undefined) return;
    const state = readSharedFilterState(sharedStateReference);
    commitFilters(current => filtersFromSharedState(state, current.unfinishedOnly));
  }, [sharedStateReference]);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const incomingKey = JSON.stringify(sharedFilters ?? {});
  const lastIncoming = useRef<SharedFilters>(sharedFilters ?? {});
  useEffect(() => {
    const incoming = JSON.parse(incomingKey) as SharedFilters;
    const previous = lastIncoming.current;
    lastIncoming.current = incoming;
    // Host updates hydrate the same controls, without emitting an echo event.
    commitFilters(current => syncSharedFilters(current, previous, incoming));
  }, [incomingKey]);

  function setFilters(update: PopulationFilters | ((previous: PopulationFilters) => PopulationFilters)) {
    const previous = filtersRef.current;
    const next = typeof update === "function" ? update(previous) : update;
    filtersRef.current = next;
    commitFilters(next);
    onFiltersChange?.(previous, next);
    // Emit only changed selections; unrelated shared variables are left alone.
    for (const field of sharedMode ? [] : SHARED_FILTER_FIELDS) {
      // Only named values can round-trip through Workshop; keep Not specified local.
      const values = sharedFilterValues(next, field).filter(value => value !== "");
      const previousValues = sharedFilterValues(previous, field).filter(value => value !== "");
      if (!sameSelection(previousValues, values)) onSharedFilterChange?.(field,
        field === "statuses" ? expandStatusValues(values, options?.statusVariants) : values);
    }
    if (previous.unfinishedOnly !== next.unfinishedOnly) onUnfinishedOnlyChange?.(next.unfinishedOnly);
  }
  // Shared criteria are already applied by the central resolver. Only this view's
  // unfinished toggle refines the bound associations; never filter them twice.
  const queryFilters = useMemo(() => sharedMode ? { ...EMPTY_FILTERS, unfinishedOnly: filters.unfinishedOnly } : filters, [sharedMode, filters]);
  const [request, setRequest] = useState<PageRequest>(() => ({ source, filters: queryFilters, cursors: [undefined], index: 0 }));
  const [pageState, setPageState] = useState<PageState>({ phase: "waiting", rows: [], error: "" });
  const [optionsState, setOptionsState] = useState<{
    source?: PopulationSource; projectsKey?: string; value?: PopulationOptions; error: string;
  }>({ error: "" });
  const [countsState, setCountsState] = useState<{
    source?: PopulationSource; filters?: PopulationFilters; value?: PopulationCounts; error: string;
  }>({ error: "" });
  const [sharedCountsState, setSharedCountsState] = useState<{
    source?: PopulationSource; filters?: PopulationFilters; value?: PopulationCounts; error: string;
  }>({ error: "" });
  const [optionsRetry, setOptionsRetry] = useState(0);
  const [countsRetry, setCountsRetry] = useState(0);
  const [characteristicsOpen, setCharacteristicsOpen] = useState(false);
  const [characteristicsRetry, setCharacteristicsRetry] = useState(0);
  const characteristicLoader = useMemo(() => createCharacteristicOptionsLoader(), []);
  const [characteristicsState, setCharacteristicsState] = useState<{
    source?: PopulationSource; vehicles?: VehicleSource; projectsKey?: string; value?: CharacteristicOptions; error: string; loading: boolean;
  }>({ error: "", loading: false });
  const characteristicPanelId = useId();
  const characteristicButton = useRef<HTMLButtonElement>(null);
  const projectsKey = JSON.stringify([...filters.projects].sort());
  const [identifier, commitIdentifier] = useState<VehicleIdentifier>(() => normalizeVehicleIdentifier(vehicleIdentifierReference));
  // Host restoration changes view preferences only; it does not emit events or touch drafts.
  useEffect(() => {
    commitIdentifier(normalizeVehicleIdentifier(vehicleIdentifierReference));
  }, [vehicleIdentifierReference]);
  useEffect(() => {
    commitFilters(current => ({ ...current, unfinishedOnly: unfinishedOnlyReference ?? false }));
  }, [unfinishedOnlyReference]);
  function setIdentifier(value: VehicleIdentifier) {
    if (value === identifier) return;
    commitIdentifier(value);
    onVehicleIdentifierChange?.(value);
  }
  const [expanded, setExpanded] = useState(new Set<string>());
  const [reviewingDrafts, setReviewingDrafts] = useState(false);
  const [draftPage, setDraftPage] = useState(0);
  const [today, setToday] = useState(localToday);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => { if (editorRow) editorClose.current?.focus(); }, [editorRow]);

  useEffect(() => {
    const region = root.current?.querySelector<HTMLElement>(".table-region");
    if (!region) return;
    // Measure the scroll viewport without a size container inside the fieldset.
    // clientWidth excludes the vertical scrollbar, keeping detail panels in view.
    const updateWidth = () => region.style.setProperty("--table-viewport-width", `${region.clientWidth}px`);
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(region);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (editorVehicleKey === undefined) return;
    const controller = new AbortController();
    setCommentState({ key: editorVehicleKey, value: null, loading: true, error: "" });
    if (!vehicleSource) {
      setCommentState({ key: editorVehicleKey, value: null, loading: false, error: "Vehicle comments are not connected." });
      return () => controller.abort();
    }
    loadVehicleComment(vehicleSource, editorVehicleKey, controller.signal).then(value => {
      if (!controller.signal.aborted) setCommentState({ key: editorVehicleKey, value, loading: false, error: "" });
    }).catch(error => {
      if (!controller.signal.aborted) setCommentState({ key: editorVehicleKey, value: null, loading: false, error: error instanceof Error ? error.message : "Comment could not be loaded." });
    });
    return () => controller.abort();
  }, [editorVehicleKey, vehicleSource, commentRetry]);

  useEffect(() => {
    const interval = window.setInterval(() => setToday(localToday()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setRequest(previous => {
        if (previous.source === source && populationFilterKey(previous.filters) === populationFilterKey(queryFilters)) return previous;
        return { source, filters: queryFilters, cursors: [undefined], index: 0 };
      });
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [source, queryFilters]);

  useEffect(() => {
    const controller = new AbortController();
    if (!request.source || request.source !== source) {
      setPageState({ request, phase: "waiting", rows: [], error: "" });
      return () => controller.abort();
    }
    setPageState({ request, phase: "loading", rows: [], error: "" });
    loadPopulationPage(request.source, request.filters, request.cursors[request.index], controller.signal, vehicleSource).then(result => {
      if (controller.signal.aborted) return;
      setPageState({ request, phase: "loaded", ...result, error: "" });
      const region = root.current?.querySelector(".table-region");
      if (region) region.scrollTop = 0;
    }).catch(error => {
      if (controller.signal.aborted) return;
      setPageState({ request, phase: "failed", rows: [], error: error instanceof Error ? error.message : "The population query failed." });
    });
    return () => controller.abort();
  }, [request, source, vehicleSource]);

  useEffect(() => {
    const controller = new AbortController();
    setOptionsState({ source: choiceSource, projectsKey, error: "" });
    if (!choiceSource) return () => controller.abort();
    loadPopulationOptions(choiceSource, controller.signal, JSON.parse(projectsKey) as string[]).then(value => {
      if (!controller.signal.aborted) setOptionsState({ source: choiceSource, projectsKey, value, error: "" });
    }).catch(error => {
      if (!controller.signal.aborted) setOptionsState({ source: choiceSource, projectsKey, error: error instanceof Error ? error.message : "Filter choices could not be loaded." });
    });
    return () => controller.abort();
  }, [choiceSource, optionsRetry, projectsKey]);

  useEffect(() => {
    if (!characteristicsOpen) return;
    const controller = new AbortController();
    const scope = { source: choiceSource, vehicles: choiceVehicles, projectsKey };
    setCharacteristicsState({ ...scope, error: "", loading: true });
    if (!choiceSource || !choiceVehicles) {
      setCharacteristicsState({ ...scope, error: choiceScopeLoading ? "" : "Waiting for the vehicle population connection.", loading: Boolean(choiceScopeLoading) });
      return () => controller.abort();
    }
    characteristicLoader.load(choiceSource, choiceVehicles, JSON.parse(projectsKey) as string[], controller.signal, value => {
      if (!controller.signal.aborted) setCharacteristicsState({ ...scope, value: sharedMode ? { ...value, usageType: [] } : value, error: "", loading: true });
    }).then(async value => {
      if (sharedStateReference !== undefined && usageSource) value = { ...value, usageType: await loadSharedUsageOptions(usageSource, usageChoiceVehicles ?? choiceVehicles, sharedStateReference, controller.signal) };
      if (!controller.signal.aborted) setCharacteristicsState({ ...scope, value, error: "", loading: false });
    }).catch(error => {
      if (!controller.signal.aborted) setCharacteristicsState(previous => ({ ...previous, ...scope,
        error: error instanceof Error ? error.message : "Characteristic choices could not be loaded.", loading: false }));
    });
    return () => controller.abort();
  }, [choiceSource, choiceVehicles, usageChoiceVehicles, choiceScopeLoading, usageSource, sharedStateReference, sharedMode, projectsKey, characteristicsOpen, characteristicsRetry, characteristicLoader]);

  useEffect(() => {
    const controller = new AbortController();
    const countSource = request.source;
    const countFilters = request.filters;
    setCountsState({ source: countSource, filters: countFilters, error: "" });
    if (!countSource || countSource !== source) return () => controller.abort();
    loadPopulationCounts(countSource, countFilters, controller.signal, vehicleSource).then(value => {
      if (!controller.signal.aborted) setCountsState({ source: countSource, filters: countFilters, value, error: "" });
    }).catch(error => {
      if (!controller.signal.aborted) setCountsState({ source: countSource, filters: countFilters, error: error instanceof Error ? error.message : "Population totals could not be loaded." });
    });
    return () => controller.abort();
  }, [request.source, request.filters, source, countsRetry, vehicleSource]);

  useEffect(() => {
    // The mockup's shared vehicle summary excludes the commissioning-only unfinished toggle.
    if (!characteristicsOpen || !request.filters.unfinishedOnly) return;
    const controller = new AbortController();
    const scope = { source: request.source, filters: request.filters };
    setSharedCountsState({ ...scope, error: "" });
    if (!request.source || request.source !== source) return () => controller.abort();
    loadPopulationCounts(request.source, { ...request.filters, unfinishedOnly: false }, controller.signal, vehicleSource).then(value => {
      if (!controller.signal.aborted) setSharedCountsState({ ...scope, value, error: "" });
    }).catch(error => {
      if (!controller.signal.aborted) setSharedCountsState({ ...scope, error: error instanceof Error ? error.message : "Matching vehicle total could not be loaded." });
    });
    return () => controller.abort();
  }, [characteristicsOpen, request.source, request.filters, source, countsRetry, vehicleSource]);

  useEffect(() => {
    function closeMenus(event: Event) {
      root.current?.querySelectorAll<HTMLDetailsElement>(".filter-menu[open], .assessment-rules[open]").forEach(menu => {
        if (event instanceof KeyboardEvent ? event.key === "Escape" : !menu.contains(event.target as Node)) menu.open = false;
      });
      if (event instanceof KeyboardEvent && event.key === "Escape" && event.target instanceof Element
        && event.target.closest(".characteristics-panel") && root.current?.contains(event.target)) {
        event.preventDefault();
        setCharacteristicsOpen(false);
        characteristicButton.current?.focus();
      }
    }
    document.addEventListener("pointerdown", closeMenus);
    document.addEventListener("keydown", closeMenus);
    return () => {
      document.removeEventListener("pointerdown", closeMenus);
      document.removeEventListener("keydown", closeMenus);
    };
  }, []);

  const currentPage = pageState.request === request;
  const filtersPending = request.source !== source || populationFilterKey(request.filters) !== populationFilterKey(queryFilters);
  const draftRows = useMemo(() => {
    const rows = new Map([...drafts].map(([key, draft]) => [key, draft.base]));
    for (const draft of commentDrafts.values()) if (!rows.has(draft.row.key)) rows.set(draft.row.key, draft.row);
    for (const draft of projectionDrafts) if (!rows.has(draft.row.key)) rows.set(draft.row.key, draft.row);
    return [...rows.values()];
  }, [drafts, commentDrafts, projectionDrafts]);
  const reviewPage = Math.min(draftPage, Math.max(0, Math.ceil(draftRows.length / PAGE_SIZE) - 1));
  const visible = useMemo(() => {
    if (!reviewingDrafts) return currentPage ? pageState.rows : [];
    const edited = [...draftRows];
    edited.sort((a, b) => (a.vin || a.vehicleId || a.contremarque || a.title_).localeCompare(b.vin || b.vehicleId || b.contremarque || b.title_) || a.project.localeCompare(b.project) || a.key.localeCompare(b.key));
    return edited.slice(reviewPage * PAGE_SIZE, (reviewPage + 1) * PAGE_SIZE);
  }, [currentPage, pageState.rows, draftRows, reviewingDrafts, reviewPage]);
  const visibleKeys = new Set(visible.map(row => row.key));
  const hiddenDrafts = draftRows.filter(row => !visibleKeys.has(row.key)).length;
  const dateCount = [...drafts.values()].reduce((count, draft) => count + changedDates(draft.base.dates, draft.dates).length, 0);
  const statusCount = [...drafts.values()].filter(draft => changedProjectFields(draft).some(field => field === "status" || field === "_Operationnal")).length;
  const draftBreakdown = [
    dateCount ? `${dateCount} ${dateCount === 1 ? "date" : "dates"}` : "",
    statusCount ? `${statusCount} ${statusCount === 1 ? "status or percentage edit" : "status or percentage edits"}` : "",
    commentDrafts.size ? `${commentDrafts.size} shared ${commentDrafts.size === 1 ? "comment" : "comments"}` : "",
    projectionDrafts.length ? `${projectionDrafts.length} ${projectionDrafts.length === 1 ? "projection" : "projections"}` : "",
  ].filter(Boolean).join(" · ");
  const invalidDrafts = [...drafts.values()].filter(draft => Object.keys(validateProjectDraft(draft, today)).length).length;
  const loading = filtersPending || !currentPage || pageState.phase === "loading" || pageState.phase === "waiting";
  const failure = hostError || (currentPage && !filtersPending ? pageState.error : "");
  const currentOptions = optionsState.source === choiceSource && optionsState.projectsKey === projectsKey;
  const options = currentOptions ? optionsState.value : undefined;
  const optionsError = choiceScopeError || (currentOptions ? optionsState.error : "");
  const currentCounts = countsState.source === source && countsState.filters === request.filters && !filtersPending;
  const totals = currentCounts ? countsState.value : undefined;
  const countsError = currentCounts ? countsState.error : "";
  const currentSharedCounts = sharedCountsState.source === source && sharedCountsState.filters === request.filters && !filtersPending;
  const sharedVehicleCount = filters.unfinishedOnly ? (currentSharedCounts ? sharedCountsState.value?.vehicles : undefined) : totals?.vehicles;
  const sharedCountsError = filters.unfinishedOnly ? (currentSharedCounts ? sharedCountsState.error : "") : countsError;
  const currentCharacteristics = characteristicsState.source === choiceSource && characteristicsState.vehicles === choiceVehicles && characteristicsState.projectsKey === projectsKey;
  const characteristicOptions = currentCharacteristics ? characteristicsState.value : undefined;
  const characteristicError = choiceScopeError || (currentCharacteristics ? characteristicsState.error : "");
  const characteristicsLoading = currentCharacteristics ? characteristicsState.loading : true;
  const characteristicCount = CHARACTERISTIC_FIELDS.reduce((sum, field) => sum + (filters.characteristics?.[field]?.length ?? 0), 0);
  const hasFilters = Boolean(filters.search || filters.projects.length || filters.statuses.length || characteristicCount || filters.unfinishedOnly);
  const pageIndex = reviewingDrafts ? reviewPage : request.index;
  const canPrevious = pageIndex > 0 && (reviewingDrafts || !loading);
  const canNext = reviewingDrafts
    ? (reviewPage + 1) * PAGE_SIZE < draftRows.length
    : !loading && !failure && Boolean(pageState.nextPageToken);

  function reloadResults() {
    setRequest(previous => ({ ...previous, cursors: [undefined], index: 0 }));
  }

  function changePage(direction: -1 | 1) {
    if (reviewingDrafts) {
      setDraftPage(reviewPage + direction);
      return;
    }
    setRequest(previous => {
      if (previous !== request) return previous;
      if (direction === -1) return { ...previous, index: previous.index - 1 };
      const cursor = pageState.nextPageToken;
      if (!cursor) return previous;
      return { ...previous, cursors: [...previous.cursors.slice(0, previous.index + 1), cursor], index: previous.index + 1 };
    });
  }

  function reviewDrafts() {
    setDraftPage(0);
    setReviewingDrafts(true);
  }

  function resetRow(row: CommissioningRow) {
    setDrafts(previous => { const next = new Map(previous); next.delete(row.key); return next; });
    setCommentDrafts(previous => { const next = new Map(previous); next.delete(row.vehicleKey); return next; });
    setProjectionDrafts(previous => previous.filter(draft => draft.row.key !== row.key));
    setSaveFeedback(undefined);
  }

  function resetAll() {
    setDrafts(new Map());
    setCommentDrafts(new Map());
    setProjectionDrafts([]);
    setSaveFeedback(undefined);
    setReviewingDrafts(false);
  }

  function closeEditor() {
    const trigger = editorTrigger.current;
    const key = editorRow?.key;
    setEditorRow(undefined);
    window.requestAnimationFrame(() => {
      const target = trigger?.isConnected ? trigger : document.getElementById(`status-${encodeURIComponent(key ?? "")}`);
      target?.focus();
    });
  }

  async function saveChanges() {
    if (savingLock.current || invalidDrafts) return;
    const operations = buildSaveOperations(drafts, commentDrafts, projectionDrafts);
    if (!operations.length) return;
    savingLock.current = true;
    setSaving(true);
    setSaveFeedback(undefined);
    setSaveProgress({ completed: 0, total: operations.length });
    let persistedChanges = false;
    try {
      const result = await saveCommissioningChanges(operations,
        async operation => {
          const edits = operation.kind === "projectionDelete"
            ? await client(deleteProjectedStatus).applyAction(operation.parameters, { $returnEdits: true })
            : operation.kind === "projectionEdit"
            ? await client(editnProjectedStatus).applyAction(operation.parameters, { $returnEdits: true })
            : operation.kind === "projection"
            ? await client(modifyVmVehicleManagementByProject).applyAction(operation.parameters, { $returnEdits: true })
            : await client(updateVehicleCommissioning).applyAction(operation.parameters, { $returnEdits: true });
          const hasEdits = edits.type === "edits" && edits.editedObjectTypes.length > 0;
          if ((operation.kind === "projection" || operation.kind === "projectionEdit" || operation.kind === "projectionDelete") && !hasEdits) {
            throw new Error("Foundry did not confirm the projection changes.");
          }
          if (hasEdits) persistedChanges = true;
        },
        completed => setSaveProgress({ completed, total: operations.length }));
      const savedProjects = new Map<string, CommissioningRow>();
      const savedComments = new Map<string, string | null>();
      const savedProjections = new Set<number>();
      for (const item of result.succeeded) {
        if (item.kind === "projection" || item.kind === "projectionEdit" || item.kind === "projectionDelete") savedProjections.add(item.id);
        else if (item.kind === "project") savedProjects.set(item.row.key, item.row);
        else savedComments.set(item.row.vehicleKey, item.parameters.historic ?? null);
      }
      setProjectionDrafts(previous => previous.filter(draft => !savedProjections.has(draft.id)));
      setDrafts(previous => {
        const next = new Map(previous);
        for (const key of savedProjects.keys()) next.delete(key);
        return next;
      });
      setCommentDrafts(previous => {
        const next = new Map(previous);
        for (const key of savedComments.keys()) next.delete(key);
        for (const [key, draft] of next) {
          const row = savedProjects.get(draft.row.key);
          if (row) next.set(key, { ...draft, row });
        }
        return next;
      });
      setCommentState(previous => previous.key && savedComments.has(previous.key)
        ? { key: previous.key, value: savedComments.get(previous.key)!, loading: false, error: "" } : previous);
      setSaveFeedback({ message: result.failed.length
        ? `${result.succeeded.length} of ${operations.length} updates saved. ${result.failed.length} could not be confirmed; their drafts are retained. Review errors and current Foundry values before retrying.`
        : `${operations.length} ${operations.length === 1 ? "update" : "updates"} saved.`, failed: result.failed });
      if (result.succeeded.length) {
        // Fresh snapshot and totals after writes; never reuse pre-save pagination tokens.
        reloadResults();
        setOptionsRetry(value => value + 1);
        setCountsRetry(value => value + 1);
        setHistoryRevision(value => value + 1);
      }
      if (!result.failed.length) setReviewingDrafts(false);
    } finally {
      savingLock.current = false;
      setSaving(false);
    }
    if (persistedChanges) onCommissioningSaved?.();
  }

  function closeCharacteristics() {
    setCharacteristicsOpen(false);
    characteristicButton.current?.focus();
  }

  function refreshCharacteristics() {
    onRetryChoiceScope?.();
    if (choiceSource && choiceVehicles) characteristicLoader.invalidate(choiceSource, choiceVehicles, filters.projects);
    setCharacteristicsRetry(value => value + 1);
  }

  return (
    <div className="commissioning-widget" ref={root}>
      <main>
        <fieldset className="widget-controls" disabled={saving}>
        <legend className="sr-only">Commissioning table and editing controls</legend>
        <div className="widget-layout">
        <header className="page-heading">
          <div className="heading-copy">
            <p className="heading-context">XCODE V2 / VEHICLE MANAGEMENT / POPULATION</p>
            <h1>Commissioning overview</h1>
            <p className="heading-description">Compare Theory and Real dates. Assess delays. Edit dates and project statuses across your population.</p>
          </div>
          <div className="assessment-date"><i className="calendar-mark" aria-hidden="true" /><div><span>Assessment date</span><strong>{formatDate(today)}</strong></div></div>
        </header>

        <section className="population-filters" aria-label="Population filters">
          <label className="filter-field vehicle-search"><span className="field-label">Find a vehicle</span>
            <span className="search-control"><i className="search-mark" aria-hidden="true" /><input type="search" placeholder="VIN, ID, title prefix or contremarque" value={filters.search}
              onChange={event => { setFilters(previous => ({ ...previous, search: event.target.value })); setReviewingDrafts(false); }} /></span>
          </label>
          <FilterMenu label="Projects" options={options?.projects ?? NO_OPTIONS} selected={filters.projects} loading={!options && !optionsError}
            onChange={projects => { setFilters(previous => ({ ...previous, projects })); setReviewingDrafts(false); }} />
          <FilterMenu label="Current project status" allLabel="All statuses" appearance={statusAppearance} sortValues={compareStatuses} countUnit={options ? "project follow-ups" : undefined} options={options?.statuses ?? NO_OPTIONS} selected={filters.statuses} loading={!options && !optionsError}
            onChange={statuses => { setFilters(previous => ({ ...previous, statuses })); setReviewingDrafts(false); }} />
          <div className="filter-field characteristics-trigger">
            <span className="field-label">Vehicle filters</span>
            <button type="button" ref={characteristicButton} aria-expanded={characteristicsOpen} aria-controls={characteristicPanelId} className={characteristicCount ? "has-selection" : undefined}
              onClick={() => setCharacteristicsOpen(value => !value)}>
              <span>{characteristicCount ? `${characteristicCount} selected values` : "IDs and characteristics"}</span><span className="chevron" aria-hidden="true" />
            </button>
          </div>
          <button type="button" className="text-button reset-filters" disabled={!hasFilters} onClick={() => { setFilters({ ...EMPTY_FILTERS }); setReviewingDrafts(false); }}>{sharedMode ? "Reset these filters" : "Reset filters"}</button>
        </section>
        {sharedNotes.length > 0 && <p className="characteristics-note">Shared scope: {sharedNotes.join(" · ")}. Additional criteria and assessment dates are managed in the central Vehicle filters.</p>}

        {characteristicsOpen && <section id={characteristicPanelId} className="characteristics-panel" aria-label="Vehicle filters">
          <div className="characteristics-heading">
            <div><h2>Vehicle filters</h2><p>Choose any values within a field. Different fields must all match. Selections are shared with Vehicle Management.</p></div>
            <div className="characteristics-actions"><button type="button" className="text-button" onClick={refreshCharacteristics} disabled={characteristicsLoading}>Refresh choices</button>
              <button type="button" className="outline-button" onClick={closeCharacteristics}>Done</button></div>
          </div>
          {characteristicError ? <div className="query-feedback" role="status">Characteristic choices could not be loaded. <span>{characteristicError}</span>
            {characteristicOptions && <span>Choices shown are incomplete.</span>}
            <button type="button" className="text-button" onClick={refreshCharacteristics}>Retry choices</button>
          </div> : characteristicsLoading && <p className="characteristics-note" role="status">{characteristicOptions
            ? "Loading more choices… You can select available values."
            : "Loading choices for vehicles in the selected projects…"}</p>}
          <div className="characteristics-grid" aria-busy={characteristicsLoading}>
            {CHARACTERISTIC_FIELDS.map(field => <FilterMenu key={field} label={CHARACTERISTIC_LABELS[field]}
              options={characteristicOptions?.[field] ?? NO_OPTIONS} selected={filters.characteristics?.[field] ?? []}
              loading={characteristicsLoading}
              onChange={values => {
                setFilters(previous => ({ ...previous, characteristics: { ...previous.characteristics, [field]: values } }));
                setReviewingDrafts(false);
              }} />)}
          </div>
          <div className="characteristics-footer">
            <span className="characteristics-note" role="status">{sharedVehicleCount !== undefined
              ? `${sharedVehicleCount.toLocaleString()} vehicles match the shared population filters`
              : sharedCountsError ? "Matching vehicle total unavailable" : "Counting vehicles matching the shared population filters…"}
              {sharedCountsError && <button type="button" className="text-button" title={sharedCountsError} onClick={() => setCountsRetry(value => value + 1)}>Retry total</button>}
            </span>
            <button type="button" className="text-button" disabled={!characteristicCount} onClick={() => {
              setFilters(previous => ({ ...previous, characteristics: {} })); setReviewingDrafts(false);
            }}>Reset vehicle filters</button>
          </div>
        </section>}

        {(filters.projects.length > 0 || filters.statuses.length > 0 || characteristicCount > 0) && <div className="filter-chips" role="group" aria-label="Active filters">
          {(["projects", "statuses"] as const).flatMap(field => filters[field].map(value => (
            <button type="button" key={`${field}-${value}`} onClick={() => {
              setFilters(previous => ({ ...previous, [field]: previous[field].filter(item => item !== value) }));
              setReviewingDrafts(false);
            }}
              aria-label={`Remove ${field} filter ${filterValueLabel(value)}`}>
              {field === "statuses" && <i className={`status-swatch ${statusAppearance(value)}`} aria-hidden="true" />}
              <span className="chip-label">{filterValueLabel(value)}</span><span className="chip-close" aria-hidden="true">×</span>
            </button>
          )))}
          {CHARACTERISTIC_FIELDS.flatMap(field => (filters.characteristics?.[field] ?? []).map(value => (
            <button type="button" key={`characteristic-${field}-${value}`} aria-label={`Remove ${CHARACTERISTIC_LABELS[field]} filter ${filterValueLabel(value)}`}
              onClick={() => {
                setFilters(previous => ({ ...previous, characteristics: { ...previous.characteristics, [field]: previous.characteristics?.[field]?.filter(item => item !== value) ?? [] } }));
                setReviewingDrafts(false);
              }}><span className="chip-label">{CHARACTERISTIC_LABELS[field]} · {filterValueLabel(value)}</span><span className="chip-close" aria-hidden="true">×</span></button>
          )))}
        </div>}

        {optionsError && <div className="query-feedback" role="status">Filter choices could not be loaded. <span>{optionsError}</span><button type="button" className="text-button" onClick={() => { onRetryChoiceScope?.(); setOptionsRetry(value => value + 1); }}>Retry choices</button></div>}
        {options?.limited && <div className="query-feedback" role="status">Filter choices reached the display limit. Narrow the bound population to refine the available choices.</div>}

        <section className="results-panel" aria-label="Vehicle-project follow-ups">
        <div className="table-toolbar">
          <span className="population-count" role="status">{reviewingDrafts ? <><strong>{draftRows.length.toLocaleString()}</strong> {draftRows.length === 1 ? "follow-up" : "follow-ups"} with drafts</>
            : totals ? <><strong>{totals.vehicles.toLocaleString()}</strong> vehicles <span className="population-separator">·</span> <strong>{totals.associations.toLocaleString()}</strong> project follow-ups</>
            : countsError ? "Population totals unavailable" : "Counting population…"}</span>
          <div className="table-tools">
            <label className="unfinished-toggle"><input type="checkbox" checked={filters.unfinishedOnly}
              onChange={event => { setFilters(previous => ({ ...previous, unfinishedOnly: event.target.checked })); setReviewingDrafts(false); }} />Only unfinished commissioning</label>
            <details className="assessment-rules"><summary>Assessment rules <span aria-hidden="true">ⓘ</span></summary>
              <div className="rules-popover">
                <strong>Theory / Real assessment</strong>
                <p>Durations use calendar days, end − start.</p>
                <p><span className="rule-dot green" /><b>On time</b><br />Real end is on or before Theory end.</p>
                <p><span className="rule-dot yellow" /><b>Late · duration respected</b><br />Real end is late and Real duration ≤ Theory duration.</p>
                <p><span className="rule-dot orange" /><b>Late · duration exceeded</b><br />Real end is late and Real duration &gt; Theory duration.</p>
                <p>Ongoing commissioning is assessed as of today. Real end stays empty.</p>
                <p>A completed commissioning with no Theory end uses the existing On time fallback and flags the missing date.</p>
              </div>
            </details>
          </div>
        </div>

        {countsError && !reviewingDrafts && <div className="query-feedback" role="status">{countsError}<button type="button" className="text-button" onClick={() => setCountsRetry(value => value + 1)}>Retry totals</button></div>}

        {reviewingDrafts && <div className="review-banner" role="status">Reviewing modified follow-ups, including those outside the current population.<button type="button" className="text-button" onClick={() => setReviewingDrafts(false)}>Return to population</button></div>}

        {saveFeedback && <div className={`save-feedback${saveFeedback.failed.length ? " save-failed" : ""}`} role="status">
          <strong>{saveFeedback.message}</strong>
          {saveFeedback.failed.length > 0 && <ul>{saveFeedback.failed.map(({ operation, message }) => <li key={`${operation.kind}-${(operation.kind === "projection" || operation.kind === "projectionEdit" || operation.kind === "projectionDelete") ? operation.id : operation.row.key}`}>
            <b>{vehicleIdentifierText(operation.row, identifier)} · {operation.kind === "comment" ? "Shared comment" : operation.row.project || "Unspecified project"}</b>
            {operation.kind === "projectionDelete" && " · Remove projection"}
            {(operation.kind === "projection" || operation.kind === "projectionEdit") && ` · ${operation.parameters.status} (${formatDate(operation.parameters.startDate)} – ${formatDate(operation.parameters.endDate)})`}: {message}
          </li>)}</ul>}
        </div>}

        <p className="table-scroll-hint">Scroll the table to view dates and actions <span aria-hidden="true">↔</span></p>
        <div className="table-region" role="region" aria-label="Commissioning population" onScroll={({ currentTarget }) => {
          currentTarget.toggleAttribute("data-scrolled", currentTarget.scrollTop > 0);
        }}>
          <table className="commissioning-table" aria-label="Commissioning dates and assessment by vehicle and project">
            <colgroup><col className="context-column" /><col className="status-column" /><col className="assessment-column" /></colgroup>
            <colgroup><col className="basis-column" /><col className="date-column" span={2} /><col className="duration-column" /></colgroup>
            <colgroup><col className="actions-column" /></colgroup>
            <thead><tr>
              <th scope="col" rowSpan={2} className="context-heading">Vehicle / project
                <select aria-label="Vehicle identifier" value={identifier} onChange={event => setIdentifier(event.target.value as VehicleIdentifier)}>
                  {(Object.keys(IDENTIFIER_LABELS) as VehicleIdentifier[]).map(value => <option key={value} value={value}>{IDENTIFIER_LABELS[value]}</option>)}
                </select>
              </th>
              <th scope="col" rowSpan={2}>Current project status</th><th scope="col" rowSpan={2}>Delivery assessment</th>
              <th scope="colgroup" colSpan={4} className="dates-heading">
                <div className="dates-heading-content">
                  <span>Commissioning dates</span>
                  <span className="date-edit-hint"><i className="edit-mark" aria-hidden="true" />Select a date to edit</span>
                </div>
              </th>
              <th scope="col" rowSpan={2}>Actions</th>
            </tr><tr className="date-headings">
              <th scope="col"><span className="sr-only">Theory or Real</span></th><th scope="col">Start</th><th scope="col">End</th>
              <th scope="col" className="duration-heading">Duration <span>calendar days</span></th>
            </tr></thead>
            <tbody>
              {failure && !reviewingDrafts ? <tr><td colSpan={8} className="table-state error-state"><strong>Unable to load this page</strong><p>{failure}</p><button type="button" className="outline-button" onClick={reloadResults}>Reload results</button></td></tr>
                : loading && !reviewingDrafts ? <tr><td colSpan={8} className="table-state"><span className="loading-indicator" aria-hidden="true" /><strong role="status">{source ? "Loading vehicle-project records" : "Waiting for Workshop parameters"}</strong><p>Loading up to {PAGE_SIZE} records for this page</p></td></tr>
                : !visible.length ? <tr><td colSpan={8} className="table-state"><strong>{reviewingDrafts ? "No modified follow-ups" : "No follow-ups in this view"}</strong>
                  <p>{reviewingDrafts ? "All drafts in this view have been cleared." : pageState.nextPageToken ? "Continue to the next page to view more results." : hasFilters ? "Adjust the population filters to broaden your results." : "No vehicle-project associations were returned for this population."}</p></td></tr>
                : visible.map((row, index) => {
                  const draft = drafts.get(row.key);
                  const dates = draft?.dates ?? row.dates;
                  const values = draft ? projectValues(draft) : row;
                  const validation = validateProjectDraft(draft ?? { base: row, dates }, today);
                  const sharedComment = commentDrafts.get(row.vehicleKey);
                  const commentReady = Boolean(sharedComment) || (commentState.key === row.vehicleKey && !commentState.loading && !commentState.error);
                  const commentValue = sharedComment ? sharedComment.value : commentState.key === row.vehicleKey ? commentState.value : null;
                  const statusEdited = Boolean(draft && changedProjectFields(draft).some(field => field === "status" || field === "_Operationnal"));
                  const editorId = `editor-${encodeURIComponent(row.key)}`;
                  const isEditing = editorRow?.key === row.key;
                  const assessment = assessCommissioning(dates, today);
                  const noDates = Object.values(dates).every(date => date === null);
                  const warnings = assessment.warnings.filter(warning => !assessment.detail.includes(warning));
                  const rowProjectionDrafts = projectionDrafts.filter(item => item.row.key === row.key);
                  const dirty = Boolean(draft || sharedComment || rowProjectionDrafts.length);
                  const isExpanded = expanded.has(row.key);
                  const timelineId = `timeline-${encodeURIComponent(row.key)}`;
                  const displayIdentifier = vehicleIdentifierText(row, identifier);
                  const context = `${displayIdentifier}, ${row.project || "Unspecified project"}`;
                  const pendingCompletion = filters.unfinishedOnly && !draft?.base.dates.comOutReal && Boolean(draft && dates.comOutReal);
                  const dateCell = (field: DateField) => <DateCell key={field} field={field} value={dates[field]} today={today}
                    changed={Boolean(draft && draft.base.dates[field] !== dates[field])} error={assessment.errors[field]} context={context}
                    onChange={value => setDrafts(previous => editDateDraft(previous, row, field, value))} />;
                  return (
                    <Fragment key={row.key}>
                      <tr className="theory-row" data-editing={isEditing || undefined} data-alternate={index % 2 === 1 || undefined}>
                        <td rowSpan={2} className="vehicle-context">
                          <button type="button" className="vehicle-link" disabled={!row.vehicleFound}
                            title={!row.vehicleFound ? "Linked vehicle unavailable" : "Open vehicle details"}
                            aria-haspopup="dialog" onClick={() => setDetailsRow(row)}>{displayIdentifier}<span aria-hidden="true">↗</span></button>
                          {identifier !== "vin" && row.vin && <span className="vehicle-secondary">{row.vin}</span>}
                          {!row.vehicleFound && <span className="vehicle-secondary">{row.vehicleKey ? "Linked vehicle unavailable" : "Vehicle reference missing"}</span>}
                          <div className="project-context"><span className="project-label">{row.project || "Unspecified project"}</span>{dirty && <span className="edited-label">Edited</span>}</div>
                        </td>
                        <td rowSpan={2} className="project-status">
                          <button type="button" id={`status-${encodeURIComponent(row.key)}`} className={`status-trigger ${statusAppearance(values.status)}${statusEdited ? " is-edited" : ""}`}
                            aria-label={`Edit status for ${context}, ${values.status || "No status"}${statusEdited ? ", edited" : ""}`} aria-expanded={isEditing} aria-controls={editorId}
                            onClick={event => {
                              if (isEditing) closeEditor();
                              else { editorTrigger.current = event.currentTarget; setEditorRow(row); }
                            }}>
                            <i className="status-swatch" aria-hidden="true" />
                            <span>{values.status || "No status"}</span><span className="chevron" aria-hidden="true" />
                          </button>
                          {values.operational !== null && <span className="operational-value"><strong>{values.operational}</strong> operational</span>}
                          <button type="button" className={`text-button comment-link${sharedComment ? " is-edited" : ""}`}
                            aria-label={`Edit shared vehicle comment for ${context}${sharedComment ? ", edited" : ""}`}
                            aria-expanded={isEditing} aria-controls={editorId} onClick={event => {
                              if (isEditing) editorClose.current?.focus();
                              else { editorTrigger.current = event.currentTarget; setEditorRow(row); }
                            }}><i className="comment-mark" aria-hidden="true" />Shared comment{sharedComment ? " · Edited" : ""}</button>
                          {validation.operational && <span className="field-error">{validation.operational}</span>}
                        </td>
                        <td rowSpan={2} className="assessment-cell">
                          {noDates ? <>
                            <span className="progress-phase">{assessment.phase}</span>
                            <span className="assessment-detail">Theory dates missing</span>
                          </> : <>
                            <div className="assessment-result"><span className={`result-pill ${assessment.tone}`}>{assessment.label}</span>{assessment.endDelay !== null && assessment.endDelay > 0 && <span className="delay-value">+{assessment.endDelay} d</span>}</div>
                            <span className="assessment-detail">{assessment.phase} · {assessment.detail}</span>
                            {warnings.length > 0 && <span className="date-warning">{warnings.join(" · ")}</span>}
                          </>}
                          {pendingCompletion && <span className="pending-completion">Leaves unfinished view after save</span>}
                        </td>
                        <td><span className="basis-label">Theory</span></td>{dateCell("comInTheory")}{dateCell("comOutTheory")}
                        <td className="duration-value">{durationText(assessment.theoryDuration)}</td>
                        <td rowSpan={2} className="row-actions"><button type="button" className="timeline-button" aria-expanded={isExpanded} aria-controls={timelineId}
                          aria-label={`${isExpanded ? "Hide" : "Show"} timeline for ${context}`} onClick={() => setExpanded(previous => {
                            const next = new Set(previous); if (next.has(row.key)) next.delete(row.key); else next.add(row.key); return next;
                          })}><span className="chevron" aria-hidden="true" />Timeline</button>
                          {dirty && <button type="button" className="text-button row-reset" aria-label={`Reset changes for ${context}${sharedComment ? ", including the shared vehicle comment" : ""}`}
                            title={sharedComment ? "Reset this project's changes and the shared comment across all its projects" : "Reset this project's changes"} onClick={() => resetRow(row)}>Reset</button>}
                        </td>
                      </tr>
                      <tr className="real-row"><td><span className="basis-label real">Real</span></td>{dateCell("comInReal")}{dateCell("comOutReal")}
                        <td className={`duration-value${assessment.tone === "orange" ? " exceeded" : ""}`}>{durationText(assessment.realDuration)}{assessment.phase === "Ongoing" && assessment.realDuration !== null && <span>to date</span>}</td>
                      </tr>
                      <tr className="status-editor-row" id={editorId} hidden={!isEditing}><td colSpan={8}>{isEditing && <section className="status-editor" aria-label={`Status and shared comment for ${context}`}>
                        <header><div><h3>Edit follow-up</h3><span>{displayIdentifier} · {row.project || "Unspecified project"}</span></div>
                          <button type="button" className="outline-button" ref={editorClose} onClick={closeEditor}>Close editor</button></header>
                        <div className="status-editor-fields">
                          <div className="project-editor-fields" role="group" aria-labelledby={`${editorId}-project-heading`}>
                            <h4 id={`${editorId}-project-heading`}>Project fields</h4>
                            <div><label htmlFor={`${editorId}-status`}>Current status</label>
                              <select id={`${editorId}-status`} value={normalizeStatus(values.status)}
                                aria-invalid={Boolean(validation.status)} aria-describedby={`${editorId}-status-note`}
                                onChange={event => setDrafts(previous => editStatusDraft(previous, row, { status: event.target.value }))}>
                                {!STATUS_ORDER.some(status => status === normalizeStatus(values.status)) && <option value={values.status} disabled>{values.status || "Select status"}</option>}
                                {STATUS_ORDER.map(status => <option key={status} value={status}>{status}</option>)}
                              </select>
                              <small id={`${editorId}-status-note`} className={validation.status ? "field-error" : undefined}>{validation.status || "Applies to this project only."}</small>
                            </div>
                            <div><label htmlFor={`${editorId}-operational`}>% Operational</label>
                              <select id={`${editorId}-operational`} value={isFunctionalPartial(values.status) && OPERATIONAL_VALUES.some(value => value === values.operational) ? values.operational ?? "" : ""}
                                disabled={!isFunctionalPartial(values.status)} aria-invalid={Boolean(validation.operational)} aria-describedby={`${editorId}-operational-note`}
                                onChange={event => setDrafts(previous => editStatusDraft(previous, row, { operational: event.target.value || null }))}>
                                <option value="">{isFunctionalPartial(values.status) ? "Select %" : "Not applicable"}</option>
                                {OPERATIONAL_VALUES.map(value => <option key={value} value={value}>{value}</option>)}
                              </select>
                              <small id={`${editorId}-operational-note`} className={validation.operational ? "field-error" : undefined}>{validation.operational || (isFunctionalPartial(values.status) ? "Required for Functional Partial." : "Cleared when another status is saved.")}</small>
                            </div>
                          </div>
                          <div className="shared-comment-field"><label htmlFor={`${editorId}-comment`}>Vehicle comment</label>
                            <p id={`${editorId}-comment-scope`}>Shared across all projects for this vehicle.</p>
                            <textarea id={`${editorId}-comment`} rows={4} value={commentReady ? commentValue ?? "" : ""} disabled={!commentReady}
                              placeholder={commentReady ? "Add a vehicle comment…" : commentState.key === row.vehicleKey && commentState.error ? "Comment unavailable" : "Loading existing comment…"} aria-describedby={`${editorId}-comment-scope ${editorId}-comment-note`}
                              onChange={event => setCommentDrafts(previous => editCommentDraft(previous, row, commentState.value, event.target.value))} />
                            <small id={`${editorId}-comment-note`}>{sharedComment ? "Unsaved comment · visible from every project of this vehicle." : "Existing text is preserved unless you edit it. Saved once per vehicle."}</small>
                            {commentState.key === row.vehicleKey && commentState.error && <div className="editor-error" role="status">{commentState.error}<button type="button" className="text-button" onClick={() => setCommentRetry(value => value + 1)}>Retry comment</button></div>}
                          </div>
                        </div>
                        <footer>Closing keeps your draft. Select <strong>Save changes</strong> to apply it.</footer>
                      </section>}</td></tr>
                      <tr className="detail-row" id={timelineId} hidden={!isExpanded}><td colSpan={8}>{isExpanded &&
                        <Timeline key={historyRevision} row={row} dates={dates} today={today} source={statusHistorySource}
                          projectionSource={projectionSource} projectionDrafts={rowProjectionDrafts} onApplyProjection={(fields, target) => {
                            const id = target?.id || ++nextProjectionId.current;
                            setProjectionDrafts(previous => {
                              const next = previous.filter(draft => draft.id !== id);
                              const base = target?.base;
                              if (base && (Object.keys(base) as (keyof ProjectionFields)[]).every(field => base[field] === fields[field])) return next;
                              return [...next, { ...target, ...fields, id, row }];
                            });
                            setSaveFeedback(undefined);
                          }} onRemoveProjection={target => {
                            const id = target.id || ++nextProjectionId.current;
                            setProjectionDrafts(previous => {
                              const next = previous.filter(draft => draft.id !== target.id);
                              return target.projectionKey ? [...next, { ...target, id, removed: true }] : next;
                            });
                            setSaveFeedback(undefined);
                          }} onUndoRemoval={id => {
                            setProjectionDrafts(previous => previous.flatMap(draft => {
                              if (draft.id !== id) return [draft];
                              const restored = undoProjectionRemoval(draft);
                              return restored ? [restored] : [];
                            }));
                            setSaveFeedback(undefined);
                          }} />}
                      </td></tr>
                    </Fragment>
                  );
                })}
            </tbody>
          </table>
        </div>
        <nav className="page-controls" aria-label="Commissioning pages">
          <span role="status">{loading && !reviewingDrafts ? "Loading page…" : `Page ${pageIndex + 1} · ${visible.length} ${reviewingDrafts ? "modified records" : "records shown"}`}</span>
          <div><button type="button" className="outline-button previous-page" disabled={!canPrevious} onClick={() => changePage(-1)}><span className="chevron" aria-hidden="true" />Previous</button><button type="button" className="outline-button next-page" disabled={!canNext} onClick={() => changePage(1)}>Next<span className="chevron" aria-hidden="true" /></button></div>
        </nav>
        </section>

        {draftRows.length > 0 && <section className="draft-footer" aria-label="Unsaved commissioning changes">
          <div className="draft-summary"><strong role="status">{saving ? `Saving ${saveProgress.completed} of ${saveProgress.total} updates…` : `${draftRows.length} ${draftRows.length === 1 ? "follow-up" : "follow-ups"} with unsaved changes`}</strong>
            <span>{draftBreakdown}</span>
            {saving && <progress value={saveProgress.completed} max={saveProgress.total} aria-label="Commissioning save progress" />}
            {hiddenDrafts > 0 && !reviewingDrafts && <button type="button" className="text-button" onClick={reviewDrafts}>{hiddenDrafts} modified {hiddenDrafts === 1 ? "follow-up hidden" : "follow-ups hidden"} · Review drafts</button>}
            {invalidDrafts > 0 && <span className="draft-validation" role="alert">Correct dates or required percentages in {invalidDrafts} modified {invalidDrafts === 1 ? "record" : "records"}.</span>}
          </div>
          <div className="draft-actions"><button type="button" className="outline-button" onClick={resetAll}>Reset changes</button><button type="button" className="primary-button" disabled={saving || invalidDrafts > 0} onClick={() => void saveChanges()}>{saving ? "Saving…" : "Save changes"}</button></div>
        </section>}
        </div>
        </fieldset>
      </main>
      {detailsRow && <VehicleDetailsDrawer row={detailsRow} draft={drafts.get(detailsRow.key)}
        sharedCommentEdited={commentDrafts.has(detailsRow.vehicleKey)} onClose={closeDetails} onOpenVehicle={onOpenVehicle} />}
    </div>
  );
}

const useWidgetContext = useFoundryWidgetContext.withTypes<typeof MainConfig>();

function ConnectedCommissioning() {
  const { parameters, emitEvent } = useWidgetContext();
  const ready = parameters.state === "loaded" || parameters.state === "reloading";
  const baseVehicles = ready ? parameters.values.baseVehicles?.objectSet : undefined;
  const choiceSource = useMemo(() => baseVehicles?.pivotTo("vehicleManagementByProjectTable1s"), [baseVehicles]);
  const statusHistorySource = useMemo(() => client(VmVehiclesProjectHistorization), []);
  const projectionSource = useMemo(() => client(VmVehicleProjectionByProject), []);
  const usageSource = useMemo(() => client(VmswAndHwConfiguration), []);
  const values = parameters.values;
  const incoming = values.filterState ?? "";
  const stateRef = useRef(readSharedFilterState());
  const lastIncoming = useRef<string>();
  const pendingStates = useRef<string[]>([]);
  let stateError = "";
  try {
    const parsed = readSharedFilterState(incoming);
    if (lastIncoming.current !== incoming) {
      const acknowledged = pendingStates.current.indexOf(incoming);
      // Older host echoes must not uncheck a newer local selection.
      pendingStates.current = acknowledged < 0 ? [] : pendingStates.current.slice(acknowledged + 1);
      const newest = pendingStates.current[pendingStates.current.length - 1];
      stateRef.current = newest ? readSharedFilterState(newest) : parsed;
      lastIncoming.current = incoming;
    }
  } catch (error) { stateError = error instanceof Error ? error.message : "Invalid shared filters."; }
  const additionalKey = stateError ? undefined : additionalSharedChoiceState(JSON.stringify(stateRef.current));
  const [choiceScope, setChoiceScope] = useState<{ base?: VehicleSource; key?: string; value?: SharedChoiceScope; usageVehicles?: VehicleSource; error: string }>({ error: "" });
  const [choiceScopeRetry, setChoiceScopeRetry] = useState(0);
  useEffect(() => {
    if (!baseVehicles || !additionalKey) return;
    let live = true;
    setChoiceScope({ base: baseVehicles, key: additionalKey, error: "" });
    const timer = window.setTimeout(() => {
      Promise.resolve().then(async () => {
        const extra = parseChoiceState(additionalKey);
        const datedUsageType = extra.rules.usageType;
        delete extra.rules.usageType;
        const scope = await resolveSharedChoiceScope(baseVehicles, extra, LINKS);
        const usageVehicles = scope.vehicles;
        if (datedUsageType) {
          const dated = await resolveSharedChoiceScope(scope.vehicles, { version: 1, query: "", rules: { usageType: datedUsageType }, usage: extra.usage }, LINKS);
          scope.vehicles = dated.vehicles;
          if (scope.associations && dated.associations) scope.associations = scope.associations.intersect(dated.associations);
        }
        return { value: scope, usageVehicles };
      }).then(({ value, usageVehicles }) => {
        if (!value.associations) throw new Error("The shared choice association scope is unavailable.");
        if (live) setChoiceScope({ base: baseVehicles, key: additionalKey, value, usageVehicles, error: "" });
      }).catch(error => {
        if (live) setChoiceScope({ base: baseVehicles, key: additionalKey, error: error instanceof Error ? error.message : "Shared filter choices could not be loaded." });
      });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [baseVehicles, additionalKey, choiceScopeRetry]);
  const currentChoiceScope = choiceScope.base === baseVehicles && choiceScope.key === additionalKey ? choiceScope : undefined;
  function updateFilters(previous: PopulationFilters, next: PopulationFilters) {
    const updated = patchSharedFilterState(stateRef.current, previous, next);
    if (JSON.stringify(updated) === JSON.stringify(stateRef.current)) return;
    stateRef.current = updated;
    const raw = JSON.stringify(updated);
    pendingStates.current.push(raw);
    emitEvent("filterStateChanged", { parameterUpdates: { filterState: raw } });
  }

  return (
    <CommissioningWidget
      source={ready && !stateError ? values.matchingAssociations?.objectSet : undefined}
      choiceSource={additionalKey ? currentChoiceScope?.value?.associations : choiceSource}
      choiceVehicleSource={additionalKey ? currentChoiceScope?.value?.vehicles : baseVehicles}
      usageChoiceVehicles={additionalKey ? currentChoiceScope?.usageVehicles : baseVehicles}
      choiceScopeError={additionalKey ? currentChoiceScope?.error : undefined}
      choiceScopeLoading={Boolean(additionalKey && !currentChoiceScope?.value && !currentChoiceScope?.error)}
      onRetryChoiceScope={() => setChoiceScopeRetry(value => value + 1)}
      sharedStateReference={stateError ? "" : JSON.stringify(stateRef.current)}
      onFiltersChange={updateFilters}
      vehicleSource={baseVehicles}
      usageSource={usageSource}
      statusHistorySource={statusHistorySource}
      projectionSource={projectionSource}
      hostError={stateError || (parameters.state === "failed" ? "Workshop parameters could not be loaded. Check the widget bindings." : ready && (!baseVehicles || !values.matchingAssociations) ? "Bind Base vehicles and Matching vehicle-project associations in Workshop." : undefined)}
      vehicleIdentifierReference={values.vehicleIdentifier}
      unfinishedOnlyReference={values.unfinishedOnly}
      onVehicleIdentifierChange={value => emitEvent("vehicleIdentifierChanged", { parameterUpdates: { vehicleIdentifier: value } })}
      onUnfinishedOnlyChange={value => emitEvent("unfinishedOnlyChanged", { parameterUpdates: { unfinishedOnly: value } })}
      onCommissioningSaved={() => emitEvent("commissioningSaved", { parameterUpdates: {} })}
      onOpenVehicle={row => emitEvent("openVehicleProject", {
        parameterUpdates: { selectedProjectName: row.project, selectedVin: row.vin },
      })}
    />
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Commissioning widget requires a root element.");
createRoot(root).render(
  <FoundryWidget config={MainConfig} client={client}>
    <ConnectedCommissioning />
  </FoundryWidget>,
);


