import { createRoot } from "react-dom/client";
import { VehicleManagementByProjectTable1, VmVehicleManagementMain } from "@custom-widget/sdk";
import { FoundryWidget, useFoundryWidgetContext } from "@osdk/widget.client-react";
import MainConfig from "./main.config.js";
import { client } from "./client.js";
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  DATE_LABELS, EMPTY_FILTERS, PAGE_SIZE, assessCommissioning, changedDates, dateFromDay,
  dayNumber, editDateDraft, formatDate, loadPopulationPage, loadPopulationOptions,
  loadPopulationCounts, localToday, populationFilterKey, IDENTIFIER_LABELS, vehicleIdentifierText,
  CHARACTERISTIC_FIELDS, CHARACTERISTIC_LABELS, createCharacteristicOptionsLoader, type CharacteristicOptions,
  validateDates, type CommissioningDates, type CommissioningRow, type DateDraft,
  type DateField, type FilterOption, type PopulationFilters, type PopulationSource,
  type PopulationCounts, type PopulationOptions, type VehicleSource, type VehicleIdentifier,
} from "./services/commissioning.js";
import "./widget.css";

interface WidgetProps {
  source?: PopulationSource;
  vehicleSource?: VehicleSource;
  todayReference?: string;
  hostError?: string;
  onOpenVehicle?: (row: CommissioningRow) => void;
}

const NO_OPTIONS: FilterOption[] = [];

function FilterMenu({ label, options, selected, loading, onChange, countUnit }: {
  label: string;
  options: FilterOption[];
  selected: string[];
  loading: boolean;
  onChange: (values: string[]) => void;
  countUnit?: string;
}) {
  const [open, setOpen] = useState(false);
  const values = useMemo(() => {
    const available = new Map<string, number | undefined>(options.map(option => [option.value, option.count]));
    for (const value of selected) if (!available.has(value)) available.set(value, countUnit ? 0 : undefined);
    return [...available].sort(([a], [b]) => a.localeCompare(b));
  }, [options, selected, countUnit]);
  return (
    <div className="filter-field">
      <span className="field-label">{label}</span>
      <details className="filter-menu" onToggle={event => setOpen(event.currentTarget.open)}>
        <summary aria-busy={loading}>
          <span>{selected.length ? `${selected.length} selected` : loading ? `Loading ${label.toLowerCase()}…` : `All ${label.toLowerCase()}`}</span>
          <span className="chevron" aria-hidden="true" />
        </summary>
        {open && <div className="filter-options" aria-label={label}>
          <button type="button" className="text-button" disabled={!selected.length} onClick={() => onChange([])}>Clear selection</button>
          {!values.length && <p>{loading ? "Loading choices…" : "No values available"}</p>}
          {values.map(([value, count]) => (
            <label key={value}>
              <input type="checkbox" checked={selected.includes(value)} onChange={event => {
                onChange(event.target.checked ? [...selected, value] : selected.filter(item => item !== value));
              }} />
              <span>{value || "Not specified"}</span>
              {countUnit && count !== undefined && <span className="filter-option-count" aria-label={`${count} ${countUnit}`} title={`${count} ${countUnit}`}>{count.toLocaleString()}</span>}
            </label>
          ))}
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
          <span>{formatDate(value)}</span><span className="edit-mark" aria-hidden="true">↗</span>
        </button>
      )}
      {error && <span id={errorId} className="field-error">{error}</span>}
    </td>
  );
}

function Timeline({ row, dates, today }: { row: CommissioningRow; dates: CommissioningDates; today: string }) {
  const points = [...Object.values(dates), today].map(dayNumber).filter((value): value is number => value !== null);
  const earliest = Math.min(...points);
  const latest = Math.max(...points);
  const padding = Math.max(2, Math.ceil((latest - earliest) * 0.08));
  const start = earliest - padding;
  const span = latest - earliest + padding * 2;
  const position = (day: number) => `${(day - start) / span * 100}%`;
  const todayPosition = position(dayNumber(today)!);
  const ticks = Array.from({ length: 5 }, (_, index) => start + Math.round(span * index / 4));
  const assessment = assessCommissioning(dates, today);

  function lane(first: string | null, last: string | null, kind: "theory" | "real") {
    const firstDay = dayNumber(first);
    const lastDay = dayNumber(last);
    const drawable = firstDay !== null && lastDay !== null && lastDay >= firstDay;
    const endpoint = firstDay ?? lastDay;
    return (
      <div className={`timeline-lane ${kind}`}>
        {ticks.map(tick => <i key={tick} className="timeline-gridline" style={{ left: position(tick) }} />)}
        {drawable ? (
          <span className={`timeline-bar ${kind}${kind === "real" && !dates.comOutReal ? " ongoing" : ""}`}
            style={{ left: position(firstDay), width: `${Math.max(0.5, (lastDay - firstDay) / span * 100)}%` }}
            title={`${formatDate(first)} to ${kind === "real" && !dates.comOutReal ? "today" : formatDate(last)}`} />
        ) : (
          <>
            {endpoint !== null && <span className={`timeline-endpoint ${kind}`} style={{ left: position(endpoint) }} />}
            <span className="timeline-unavailable">
              {kind === "real" && !first && !last ? "Not started" : "Dates incomplete or inconsistent"}
            </span>
          </>
        )}
        <i className="today-marker" style={{ left: todayPosition }}>{kind === "theory" && <span>Today</span>}</i>
      </div>
    );
  }

  return (
    <div className="timeline-detail" data-tone={assessment.tone}>
      <div className="timeline-heading"><strong>Theory / Real timeline</strong><span>{row.project || "Unspecified project"} · {formatDate(today)}</span></div>
      <div className="timeline-chart" role="img"
        aria-label={`Theory ${formatDate(dates.comInTheory)} to ${formatDate(dates.comOutTheory)}. Real ${formatDate(dates.comInReal)} to ${dates.comOutReal ? formatDate(dates.comOutReal) : dates.comInReal ? "today, ongoing" : "not started"}. ${assessment.label}.`}>
        <div className="timeline-axis">{ticks.map(tick => <span key={tick} style={{ left: position(tick) }}>{formatDate(dateFromDay(tick), false)}</span>)}</div>
        <span className="lane-label">Theory</span>{lane(dates.comInTheory, dates.comOutTheory, "theory")}
        <span className="lane-label real">Real{dates.comInReal && !dates.comOutReal ? " · to date" : ""}</span>
        {lane(dates.comInReal, dates.comOutReal || (dates.comInReal ? today : null), "real")}
      </div>
      <div className="timeline-notes">
        <span>{assessment.startDelay === null ? "Start comparison unavailable" : `Start difference ${assessment.startDelay > 0 ? "+" : ""}${assessment.startDelay} d`}</span>
        <span>{assessment.endDelay === null ? "End comparison unavailable" : `${dates.comOutReal ? "Real end" : "Today"} ${assessment.endDelay > 0 ? "+" : ""}${assessment.endDelay} d against Theory end`}</span>
      </div>
    </div>
  );
}

function statusAppearance(status: string): string {
  const value = status.toLowerCase();
  if (value === "customer usage") return "green";
  if (value === "functional partial") return "orange";
  if (value === "blocking point") return "red";
  if (value.startsWith("commissioning phase")) return "purple";
  return "neutral";
}

function durationText(value: number | null): string {
  return value === null ? "—" : `${value} d`;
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

export function CommissioningWidget({ source, vehicleSource, todayReference, hostError, onOpenVehicle }: WidgetProps) {
  const [drafts, setDrafts] = useState(new Map<string, DateDraft>());
  const [filters, setFilters] = useState({ ...EMPTY_FILTERS });
  const [request, setRequest] = useState<PageRequest>(() => ({ source, filters, cursors: [undefined], index: 0 }));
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
  const [identifier, setIdentifier] = useState<VehicleIdentifier>("title_");
  const [expanded, setExpanded] = useState(new Set<string>());
  const [reviewingDrafts, setReviewingDrafts] = useState(false);
  const [draftPage, setDraftPage] = useState(0);
  const [browserToday, setBrowserToday] = useState(localToday);
  const root = useRef<HTMLDivElement>(null);
  const today = todayReference?.trim() || browserToday;
  const validToday = dayNumber(today) !== null;

  useEffect(() => {
    const interval = window.setInterval(() => setBrowserToday(localToday()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setRequest(previous => {
        if (previous.source === source && populationFilterKey(previous.filters) === populationFilterKey(filters)) return previous;
        return { source, filters, cursors: [undefined], index: 0 };
      });
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [source, filters]);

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
    setOptionsState({ source, projectsKey, error: "" });
    if (!source) return () => controller.abort();
    loadPopulationOptions(source, controller.signal, JSON.parse(projectsKey) as string[]).then(value => {
      if (!controller.signal.aborted) setOptionsState({ source, projectsKey, value, error: "" });
    }).catch(error => {
      if (!controller.signal.aborted) setOptionsState({ source, projectsKey, error: error instanceof Error ? error.message : "Filter choices could not be loaded." });
    });
    return () => controller.abort();
  }, [source, optionsRetry, projectsKey]);

  useEffect(() => {
    if (!characteristicsOpen) return;
    const controller = new AbortController();
    const scope = { source, vehicles: vehicleSource, projectsKey };
    setCharacteristicsState({ ...scope, error: "", loading: true });
    if (!source || !vehicleSource) {
      setCharacteristicsState({ ...scope, error: "Waiting for the vehicle population connection.", loading: false });
      return () => controller.abort();
    }
    characteristicLoader.load(source, vehicleSource, JSON.parse(projectsKey) as string[], controller.signal, value => {
      if (!controller.signal.aborted) setCharacteristicsState({ ...scope, value, error: "", loading: true });
    }).then(value => {
      if (!controller.signal.aborted) setCharacteristicsState({ ...scope, value, error: "", loading: false });
    }).catch(error => {
      if (!controller.signal.aborted) setCharacteristicsState(previous => ({ ...previous, ...scope,
        error: error instanceof Error ? error.message : "Characteristic choices could not be loaded.", loading: false }));
    });
    return () => controller.abort();
  }, [source, vehicleSource, projectsKey, characteristicsOpen, characteristicsRetry, characteristicLoader]);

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
  const filtersPending = request.source !== source || populationFilterKey(request.filters) !== populationFilterKey(filters);
  const reviewPage = Math.min(draftPage, Math.max(0, Math.ceil(drafts.size / PAGE_SIZE) - 1));
  const visible = useMemo(() => {
    if (!reviewingDrafts) return currentPage ? pageState.rows : [];
    const edited = [...drafts.values()].map(draft => draft.base);
    edited.sort((a, b) => (a.vin || a.vehicleId || a.contremarque || a.title_).localeCompare(b.vin || b.vehicleId || b.contremarque || b.title_) || a.project.localeCompare(b.project) || a.key.localeCompare(b.key));
    return edited.slice(reviewPage * PAGE_SIZE, (reviewPage + 1) * PAGE_SIZE);
  }, [currentPage, pageState.rows, drafts, reviewingDrafts, reviewPage]);
  const visibleKeys = new Set(visible.map(row => row.key));
  const hiddenDrafts = [...drafts.keys()].filter(key => !visibleKeys.has(key)).length;
  const dateCount = [...drafts.values()].reduce((count, draft) => count + changedDates(draft.base.dates, draft.dates).length, 0);
  const invalidDrafts = validToday ? [...drafts.values()].filter(draft => Object.keys(validateDates(draft.dates, today)).length).length : drafts.size;
  const loading = filtersPending || !currentPage || pageState.phase === "loading" || pageState.phase === "waiting";
  const failure = hostError || (currentPage && !filtersPending ? pageState.error : "");
  const currentOptions = optionsState.source === source && optionsState.projectsKey === projectsKey;
  const options = currentOptions ? optionsState.value : undefined;
  const optionsError = currentOptions ? optionsState.error : "";
  const currentCounts = countsState.source === source && countsState.filters === request.filters && !filtersPending;
  const totals = currentCounts ? countsState.value : undefined;
  const countsError = currentCounts ? countsState.error : "";
  const currentSharedCounts = sharedCountsState.source === source && sharedCountsState.filters === request.filters && !filtersPending;
  const sharedVehicleCount = filters.unfinishedOnly ? (currentSharedCounts ? sharedCountsState.value?.vehicles : undefined) : totals?.vehicles;
  const sharedCountsError = filters.unfinishedOnly ? (currentSharedCounts ? sharedCountsState.error : "") : countsError;
  const currentCharacteristics = characteristicsState.source === source && characteristicsState.vehicles === vehicleSource && characteristicsState.projectsKey === projectsKey;
  const characteristicOptions = currentCharacteristics ? characteristicsState.value : undefined;
  const characteristicError = currentCharacteristics ? characteristicsState.error : "";
  const characteristicsLoading = currentCharacteristics ? characteristicsState.loading : true;
  const characteristicCount = CHARACTERISTIC_FIELDS.reduce((sum, field) => sum + (filters.characteristics?.[field]?.length ?? 0), 0);
  const pageIndex = reviewingDrafts ? reviewPage : request.index;
  const canPrevious = pageIndex > 0 && (reviewingDrafts || !loading);
  const canNext = reviewingDrafts
    ? (reviewPage + 1) * PAGE_SIZE < drafts.size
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

  function resetRow(key: string) {
    setDrafts(previous => { const next = new Map(previous); next.delete(key); return next; });
  }

  function resetAll() {
    setDrafts(new Map());
    setReviewingDrafts(false);
  }

  function closeCharacteristics() {
    setCharacteristicsOpen(false);
    characteristicButton.current?.focus();
  }

  function refreshCharacteristics() {
    if (source && vehicleSource) characteristicLoader.invalidate(source, vehicleSource, filters.projects);
    setCharacteristicsRetry(value => value + 1);
  }

  return (
    <div className="commissioning-widget" ref={root}>
      <main>
        <div className="page-heading">
          <div><p className="eyebrow">Vehicle / project follow-up</p><h1>Commissioning</h1></div>
          <div className="assessment-date"><span className="calendar-mark" aria-hidden="true" /><span>Assessed on <strong>{validToday ? formatDate(today) : today}</strong></span></div>
        </div>

        <section className="population-filters" aria-label="Population filters">
          <FilterMenu label="Projects" options={options?.projects ?? NO_OPTIONS} selected={filters.projects} loading={!options && !optionsError}
            onChange={projects => { setFilters(previous => ({ ...previous, projects })); setReviewingDrafts(false); }} />
          <FilterMenu label="Statuses" countUnit={options ? "project follow-ups" : undefined} options={options?.statuses ?? NO_OPTIONS} selected={filters.statuses} loading={!options && !optionsError}
            onChange={statuses => { setFilters(previous => ({ ...previous, statuses })); setReviewingDrafts(false); }} />
          <label className="filter-field vehicle-search"><span className="field-label">Vehicle</span>
            <input type="search" placeholder="Search VIN, Vehicle ID, Contremarque or Title prefix" value={filters.search}
              onChange={event => { setFilters(previous => ({ ...previous, search: event.target.value })); setReviewingDrafts(false); }} />
          </label>
          <div className="filter-field characteristics-trigger">
            <span className="field-label">Vehicle characteristics</span>
            <button type="button" ref={characteristicButton} aria-expanded={characteristicsOpen} aria-controls={characteristicPanelId}
              onClick={() => setCharacteristicsOpen(value => !value)}>
              <span>{characteristicCount ? `${characteristicCount} selected values` : "All characteristics"}</span><span className="chevron" aria-hidden="true" />
            </button>
          </div>
          <button type="button" className="text-button reset-filters" onClick={() => { setFilters({ ...EMPTY_FILTERS }); setReviewingDrafts(false); }}>Reset filters</button>
        </section>

        {characteristicsOpen && <section id={characteristicPanelId} className="characteristics-panel" aria-label="Vehicle characteristics">
          <div className="characteristics-heading">
            <div><h2>Vehicle characteristics</h2><p>Choose any values within a field. Different fields must all match.</p></div>
            <div><button type="button" className="text-button" onClick={refreshCharacteristics} disabled={characteristicsLoading}>Refresh choices</button>
              <button type="button" className="text-button" onClick={closeCharacteristics}>Done</button></div>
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
            }}>Reset characteristics</button>
          </div>
        </section>}

        {(filters.projects.length > 0 || filters.statuses.length > 0 || characteristicCount > 0) && <div className="filter-chips">
          {(["projects", "statuses"] as const).flatMap(field => filters[field].map(value => (
            <button type="button" key={`${field}-${value}`} onClick={() => {
              setFilters(previous => ({ ...previous, [field]: previous[field].filter(item => item !== value) }));
              setReviewingDrafts(false);
            }}
              aria-label={`Remove ${field} filter ${value || "Not specified"}`}>
              {value || "Not specified"}<span aria-hidden="true">×</span>
            </button>
          )))}
          {CHARACTERISTIC_FIELDS.flatMap(field => (filters.characteristics?.[field] ?? []).map(value => (
            <button type="button" key={`characteristic-${field}-${value}`} aria-label={`Remove ${CHARACTERISTIC_LABELS[field]} filter ${value || "Not specified"}`}
              onClick={() => {
                setFilters(previous => ({ ...previous, characteristics: { ...previous.characteristics, [field]: previous.characteristics?.[field]?.filter(item => item !== value) ?? [] } }));
                setReviewingDrafts(false);
              }}>{CHARACTERISTIC_LABELS[field]}: {value || "Not specified"}<span aria-hidden="true">×</span></button>
          )))}
        </div>}

        {optionsError && <div className="query-feedback" role="status">Filter choices could not be loaded. <span>{optionsError}</span><button type="button" className="text-button" onClick={() => setOptionsRetry(value => value + 1)}>Retry choices</button></div>}
        {options?.limited && <div className="query-feedback" role="status">Filter choices reached the display limit. Narrow the bound population to refine the available choices.</div>}

        <div className="table-toolbar">
          <div className="population-scope">
            <label className="unfinished-toggle"><input type="checkbox" checked={filters.unfinishedOnly}
              onChange={event => { setFilters(previous => ({ ...previous, unfinishedOnly: event.target.checked })); setReviewingDrafts(false); }} />Only unfinished commissioning</label>
            <span className="population-count" role="status">{reviewingDrafts ? `${drafts.size} modified follow-ups`
              : totals ? `${totals.vehicles.toLocaleString()} vehicles · ${totals.associations.toLocaleString()} project follow-ups`
              : countsError ? "Population totals unavailable" : "Counting population…"}</span>
          </div>
          <div className="table-tools">
            <span className="edit-hint">Select a date to edit</span>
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

        <div className="table-region" role="region" aria-label="Commissioning population">
          <table className="commissioning-table" aria-label="Commissioning dates and assessment by vehicle and project">
            <colgroup><col className="context-column" /><col className="status-column" /><col className="assessment-column" /><col className="basis-column" /><col className="date-column" /><col className="date-column" /><col className="duration-column" /><col className="actions-column" /></colgroup>
            <thead><tr>
              <th scope="col" className="context-heading">Vehicle / project
                <select aria-label="Vehicle identifier" value={identifier} onChange={event => setIdentifier(event.target.value as VehicleIdentifier)}>
                  {(Object.keys(IDENTIFIER_LABELS) as VehicleIdentifier[]).map(value => <option key={value} value={value}>{IDENTIFIER_LABELS[value]}</option>)}
                </select>
              </th>
              <th scope="col">Current project<br />status</th><th scope="col">Delivery assessment</th>
              <th scope="col"><span className="sr-only">Theory or Real</span></th><th scope="col">Start</th><th scope="col">End</th>
              <th scope="col" className="duration-heading">Duration<span>calendar days</span></th>
              <th scope="col"><span className="sr-only">Timeline and reset</span></th>
            </tr></thead>
            <tbody>
              {!validToday ? <tr><td colSpan={8} className="table-state"><strong>Invalid Today reference</strong><p>Set the Today parameter to a valid YYYY-MM-DD calendar date.</p></td></tr>
                : failure && !reviewingDrafts ? <tr><td colSpan={8} className="table-state error-state"><strong>Unable to load this page</strong><p>{failure}</p><button type="button" className="outline-button" onClick={reloadResults}>Reload results</button></td></tr>
                : loading && !reviewingDrafts ? <tr><td colSpan={8} className="table-state"><span className="loading-indicator" aria-hidden="true" /><strong role="status">{source ? "Loading vehicle-project records" : "Waiting for Workshop parameters"}</strong><p>Loading up to {PAGE_SIZE} records for this page</p></td></tr>
                : !visible.length ? <tr><td colSpan={8} className="table-state"><strong>No follow-ups in this view</strong><p>{pageState.nextPageToken && !reviewingDrafts ? "Continue to the next page to view more results." : "Adjust the population filters or check the bound population."}</p></td></tr>
                : visible.map(row => {
                  const draft = drafts.get(row.key);
                  const dates = draft?.dates ?? row.dates;
                  const assessment = assessCommissioning(dates, today);
                  const warnings = assessment.warnings.filter(warning => !assessment.detail.includes(warning));
                  const dirty = Boolean(draft);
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
                      <tr className="theory-row" data-tone={assessment.tone}>
                        <td rowSpan={2} className="vehicle-context">
                          <button type="button" className="vehicle-link" disabled={!row.vehicleFound || !onOpenVehicle}
                            title={!onOpenVehicle ? "Vehicle navigation is available when connected to Workshop." : !row.vehicleFound ? "Linked vehicle unavailable" : "Open Vehicle Project"}
                            onClick={() => onOpenVehicle?.(row)}>{displayIdentifier}<span aria-hidden="true">↗</span></button>
                          {identifier !== "vin" && row.vin && <span className="vehicle-secondary">{row.vin}</span>}
                          {!row.vehicleFound && <span className="vehicle-secondary">{row.vehicleKey ? "Linked vehicle unavailable" : "Vehicle reference missing"}</span>}
                          <div className="project-context"><span className="project-label">{row.project || "Unspecified project"}</span>{dirty && <span className="edited-label">Edited</span>}</div>
                        </td>
                        <td rowSpan={2} className="project-status"><span className={`status-pill ${statusAppearance(row.status)}`}>{row.status || "No status"}</span>
                          {row.operational !== null && <span className="operational-value">% Operational · {row.operational}</span>}
                        </td>
                        <td rowSpan={2} className="assessment-cell"><span className="progress-phase">{assessment.phase}</span>
                          <div className="assessment-result"><span className={`result-pill ${assessment.tone}`}>{assessment.label}</span>{assessment.endDelay !== null && assessment.endDelay > 0 && <span className="delay-value">+{assessment.endDelay} d</span>}</div>
                          <span className="assessment-detail">{assessment.detail}</span>
                          {warnings.length > 0 && <span className="date-warning">{warnings.join(" · ")}</span>}
                          {pendingCompletion && <span className="pending-completion">Leaves unfinished view after save</span>}
                        </td>
                        <td><span className="basis-label">Theory</span></td>{dateCell("comInTheory")}{dateCell("comOutTheory")}
                        <td className="duration-value">{durationText(assessment.theoryDuration)}</td>
                        <td rowSpan={2} className="row-actions"><button type="button" className="timeline-button" aria-expanded={isExpanded} aria-controls={timelineId}
                          aria-label={`${isExpanded ? "Hide" : "Show"} timeline for ${context}`} onClick={() => setExpanded(previous => {
                            const next = new Set(previous); if (next.has(row.key)) next.delete(row.key); else next.add(row.key); return next;
                          })}><span className="chevron" aria-hidden="true" />Timeline</button>
                          {dirty && <button type="button" className="text-button row-reset" aria-label={`Reset dates for ${context}`} onClick={() => resetRow(row.key)}>Reset</button>}
                        </td>
                      </tr>
                      <tr className="real-row"><td><span className="basis-label real">Real</span></td>{dateCell("comInReal")}{dateCell("comOutReal")}
                        <td className={`duration-value${assessment.tone === "orange" ? " exceeded" : ""}`}>{durationText(assessment.realDuration)}{assessment.phase === "Ongoing" && assessment.realDuration !== null && <span>to date</span>}</td>
                      </tr>
                      <tr className="detail-row" id={timelineId} hidden={!isExpanded}><td colSpan={8}>{isExpanded && <Timeline row={row} dates={dates} today={today} />}</td></tr>
                    </Fragment>
                  );
                })}
            </tbody>
          </table>
        </div>
        <nav className="page-controls" aria-label="Commissioning pages">
          <span role="status">{loading && !reviewingDrafts ? "Loading page…" : `Page ${pageIndex + 1} · ${visible.length} ${reviewingDrafts ? "modified records" : "records shown"}`}</span>
          <div><button type="button" className="outline-button" disabled={!canPrevious} onClick={() => changePage(-1)}>Previous</button><button type="button" className="outline-button" disabled={!canNext} onClick={() => changePage(1)}>Next</button></div>
        </nav>
        <div className="table-footnote"><span>Durations use calendar days, end − start.</span><span>Ongoing commissioning uses today. Real end stays empty.</span></div>

        {drafts.size > 0 && <section className="draft-footer" aria-label="Unsaved date changes">
          <div className="draft-summary"><strong role="status">{drafts.size} modified {drafts.size === 1 ? "follow-up" : "follow-ups"} · {dateCount} changed {dateCount === 1 ? "date" : "dates"}</strong>
            <span>Drafts are local to this widget session. Saving is not connected yet.</span>
            {hiddenDrafts > 0 && !reviewingDrafts && <button type="button" className="text-button" onClick={reviewDrafts}>{hiddenDrafts} modified {hiddenDrafts === 1 ? "follow-up hidden" : "follow-ups hidden"} · Review drafts</button>}
            {invalidDrafts > 0 && <span className="draft-validation" role="alert">Correct highlighted dates in {invalidDrafts} modified {invalidDrafts === 1 ? "follow-up" : "follow-ups"}.</span>}
          </div>
          <div className="draft-actions"><button type="button" className="outline-button" onClick={resetAll}>Reset changes</button><button type="button" className="primary-button" disabled title="Saving requires the existing project update Action to be connected.">Save changes</button></div>
        </section>}
      </main>
    </div>
  );
}

const useWidgetContext = useFoundryWidgetContext.withTypes<typeof MainConfig>();

function ConnectedCommissioning() {
  const { parameters, emitEvent } = useWidgetContext();
  const population = parameters.values.population?.objectSet;
  const ready = parameters.state === "loaded" || parameters.state === "reloading";
  const vehicleSource = useMemo(() => client(VmVehicleManagementMain), []);
  const source = useMemo(() => {
    if (!ready) return undefined;
    return population ?? client(VehicleManagementByProjectTable1);
  }, [population, ready]);

  return (
    <CommissioningWidget
      source={source}
      vehicleSource={vehicleSource}
      todayReference={parameters.values.today}
      hostError={parameters.state === "failed" ? "Workshop parameters could not be loaded. Check the widget bindings." : undefined}
      onOpenVehicle={row => emitEvent("openVehicleProject", {
        parameterUpdates: { selectedVehicleKey: row.vehicleKey, selectedProjectKey: row.key },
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


