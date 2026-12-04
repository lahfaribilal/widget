import {
  Edits, Filters, LocalDate, OntologyEditFunction, Timestamp, UserFacingError,
} from "@foundry/functions-api";
import { Uuid } from "@foundry/functions-utils";
import {
  Objects, VehicleManagementByProjectTable1, VmVehicleManagementMain,
  VmVehicleProjectionByProject, VmVehiclesProjectHistorization,
} from "@foundry/ontology-api";

export class CommissioningFunctions {
  // Re-export this class from src/index.ts to expose the function in Foundry.
  // Bind currentUser to the authenticated Action user.
  // Listed dates/historic with omitted values are cleared; unlisted fields are untouched.
  // Include historic in only one submitted patch per vehicle.
  @Edits(VehicleManagementByProjectTable1, VmVehicleManagementMain,
    VmVehiclesProjectHistorization, VmVehicleProjectionByProject)
  @OntologyEditFunction()
  public async updateCommissioning(
    project: VehicleManagementByProjectTable1,
    changedFields: string[],
    currentUser: string,
    status?: string,
    operational?: string,
    comInTheory?: LocalDate,
    comOutTheory?: LocalDate,
    comInReal?: LocalDate,
    comOutReal?: LocalDate,
    historic?: string,
  ): Promise<void> {
    const DATE_FIELDS = ["comInTheory", "comOutTheory", "comInReal", "comOutReal"] as const;
    type DateField = typeof DATE_FIELDS[number];
    const EDITABLE_FIELDS: readonly string[] = ["status", "_Operationnal", "historic", ...DATE_FIELDS];
    const PERCENTAGES = ["25%", "50%", "75%", "100%"];

    function dateValue(value?: LocalDate): number | undefined {
      return value?.toJsDate().getTime();
    }

    function createSnapshot(
      project: VehicleManagementByProjectTable1,
      vehicle: VmVehicleManagementMain,
      user: string,
      now: Timestamp,
    ): VmVehiclesProjectHistorization {
      const history = Objects.create().vmVehiclesProjectHistorization(Uuid.random());
      history.status = project.status;
      history.operational = project._Operationnal;
      for (const field of DATE_FIELDS) history[field] = project[field];
      history.projectPk = project.pk;
      history.projectConcerned = project.projectConecned;
      history.vehiclePk = project.pkLink;
      history.vin = project.vin;
      history.creator = vehicle.creator;
      history.user = user;
      history.modificationTimestamp = now;
      history.historic = vehicle.historic;
      history.technicalEvents = vehicle.technicalEvents;
      history.location = vehicle.location;
      history.troubleshooting = vehicle.troubleshooting;
      return history;
    }

    if (!changedFields.length || changedFields.some(f => !EDITABLE_FIELDS.includes(f))) {
      throw new UserFacingError("Select only supported commissioning fields to update.");
    }
    if (!currentUser.trim()) throw new UserFacingError("The Action user is required.");
    const fields = new Set(changedFields);
    const statusRequested = fields.has("status");
    const operationalRequested = fields.has("_Operationnal");
    const nextStatus = statusRequested ? status : project.status;
    let nextOperational = operationalRequested ? operational : project._Operationnal;

    if (statusRequested) {
      if (!status || !status.trim()) throw new UserFacingError("Select a project status.");
      const allowed = await Objects.search().hiddenVehicleManagementDropdownMapping()
        .filter(row => row.newStatus.exactMatch(status))
        .orderBy(row => row.newStatus.asc()).takeAsync(1);
      if (!allowed.length) throw new UserFacingError("The selected project status is not allowed.");
    }
    if (statusRequested || operationalRequested) {
      if (!nextStatus) throw new UserFacingError("Select a project status first.");
      // Preserve the mapping's exact stored value; accommodate the legacy case mismatch.
      if (nextStatus.toLowerCase() === "functional partial") {
        if (!nextOperational || !PERCENTAGES.includes(nextOperational)) {
          throw new UserFacingError("Functional Partial requires 25%, 50%, 75%, or 100% Operational.");
        }
      } else {
        nextOperational = undefined;
      }
    }

    const supplied = { comInTheory, comOutTheory, comInReal, comOutReal };
    const dates = {} as Record<DateField, LocalDate | undefined>;
    for (const field of DATE_FIELDS) {
      dates[field] = fields.has(field) ? supplied[field] : project[field];
    }
    const dateChanges = DATE_FIELDS.filter(field =>
      dateValue(dates[field]) !== dateValue(project[field]));
    const statusChanged = nextStatus !== project.status;
    const operationalChanged = nextOperational !== project._Operationnal;
    const timelineChanged = statusChanged || operationalChanged;
    const projectChanged = timelineChanged || dateChanges.length > 0;
    const commentRequested = fields.has("historic");
    if (!projectChanged && !commentRequested) return;

    if (!project.pkLink || (projectChanged && !project.projectConecned)) {
      throw new UserFacingError("The association is missing its vehicle or project reference.");
    }
    const vehicles = await Objects.search().vmVehicleManagementMain()
      .filter(vehicle => vehicle.title.exactMatch(project.pkLink!))
      .orderBy(vehicle => vehicle.title.asc()).takeAsync(2);
    if (vehicles.length !== 1) {
      throw new UserFacingError("Expected exactly one vehicle for this association.");
    }
    const vehicle = vehicles[0];
    const commentChanged = commentRequested && historic !== vehicle.historic;
    if (!projectChanged && !commentChanged) return;

    // Same Today convention as the supplied TSv1 function; align the host override before release.
    const today = LocalDate.now();
    const now = Timestamp.now();
    // Existing invalid project dates do not prevent an independent vehicle comment edit.
    if (projectChanged) {
      for (const [start, end] of [
        ["comInTheory", "comOutTheory"], ["comInReal", "comOutReal"],
      ] as const) {
        if (dates[start] && dates[end] && dateValue(dates[end])! < dateValue(dates[start])!) {
          throw new UserFacingError(`${end} must be on or after ${start}.`);
        }
      }
      for (const field of ["comInReal", "comOutReal"] as const) {
        if (dates[field] && dateValue(dates[field])! > dateValue(today)!) {
          throw new UserFacingError(`${field} cannot be in the future.`);
        }
      }
    }
    let vehicleStatuses: string[] | undefined;
    if (statusChanged) {
      const matches = (vehicle.projectConcerned ?? [])
        .map((name: string, index: number) => name === project.projectConecned ? index : -1)
        .filter((index: number) => index >= 0);
      if (matches.length !== 1) {
        throw new UserFacingError("The vehicle's project list does not uniquely match this association.");
      }
      vehicleStatuses = [...(vehicle.status ?? [])];
      while (vehicleStatuses.length <= matches[0]) vehicleStatuses.push("");
      vehicleStatuses[matches[0]] = nextStatus!;
    }

    let previous: VmVehiclesProjectHistorization | undefined;
    let next: VmVehiclesProjectHistorization | undefined;
    let projection: VmVehicleProjectionByProject | undefined;
    if (timelineChanged) {
      // Resolve existing periods before creating anything: searches do not include pending edits.
      const timeline = Objects.search().vmVehiclesProjectHistorization().filter(record =>
        Filters.and(
          record.projectPk.exactMatch(project.pk),
          Filters.or(record.hitorizationSource.exactMatch("TimeLine_View"),
            record.hitorizationSource.exactMatch("Timeline_view Projection")),
        ));
      const [preceding, following] = await Promise.all([
        timeline.filter(record => record.statusStartTime.range().lte(now))
          .orderBy(record => record.statusStartTime.desc()).takeAsync(1),
        timeline.filter(record => record.statusStartTime.range().gt(now))
          .orderBy(record => record.statusStartTime.asc()).takeAsync(1),
      ]);
      previous = preceding[0];
      next = following[0];
      // Do not extend an already ended period to the present.
      if (previous?.statusEndTime && previous.statusEndTime.getTime() <= now.getTime()) {
        previous = undefined;
      }
      if (previous?.hitorizationSource === "Timeline_view Projection") {
        const projections = await Objects.search().vmVehicleProjectionByProject()
          .filter(record => record.historyRecordId.exactMatch(previous!.primaryKey_))
          .orderBy(record => record.historyRecordId.asc()).takeAsync(2);
        if (projections.length !== 1) {
          throw new UserFacingError("The active projected status has no unique linked projection.");
        }
        projection = projections[0];
      }
    }

    if (statusChanged) project.status = nextStatus;
    if (operationalChanged) project._Operationnal = nextOperational;
    for (const field of dateChanges) project[field] = dates[field];
    if (projectChanged) project.modificationTimestamp = now;
    if (vehicleStatuses) vehicle.status = vehicleStatuses;
    if (commentChanged) vehicle.historic = historic;

    const audit = createSnapshot(project, vehicle, currentUser, now);
    // Date/comment-only audits never create a status timeline period.
    audit.hitorizationSource = timelineChanged ? "Status_Update" : "Commissioning_Update";
    project.vmVehiclesProjectHistorizations.add(audit);
    if (timelineChanged) {
      if (previous) {
        previous.statusEndTime = now;
        previous.endDateProjection = today;
      }
      if (projection) projection.endDate = today;
      const period = createSnapshot(project, vehicle, currentUser, now);
      period.hitorizationSource = "TimeLine_View";
      period.projectStatus = "Project Status";
      period.linkedUpdateHistory = audit.primaryKey_;
      period.statusStartTime = now;
      // Preserve a future planned transition rather than overlapping it indefinitely.
      period.statusEndTime = next?.statusStartTime;
      project.vmVehiclesProjectHistorizations.add(period);
    }
  }
}
