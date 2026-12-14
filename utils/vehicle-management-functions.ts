import {
  Edits, Filters, LocalDate, OntologyEditFunction, Timestamp, UserFacingError,
} from "@foundry/functions-api";
import { Uuid } from "@foundry/functions-utils";
import {
  Objects, VehicleManagementByProjectTable1, VmVehicleProjectionByProject, VmVehiclesProjectHistorization,
} from "@foundry/ontology-api";

export class VehicleManagementFunctions {
  @Edits(VehicleManagementByProjectTable1, VmVehicleProjectionByProject, VmVehiclesProjectHistorization)
  @OntologyEditFunction()
  public async addProjectedStatus(
    project: VehicleManagementByProjectTable1,
    status: string,
    startDate: LocalDate,
    endDate: LocalDate,
    operational?: string,
    currentUser?: string,
  ): Promise<void> {
    const PROJECTION_SOURCE = "Timeline_view Projection";
    const OPERATIONAL_VALUES = ["25%", "50%", "75%"];

    function calendarDay(date?: LocalDate, legacyTime?: Timestamp): number | undefined {
      if (date) return date.toJsDate().getTime();
      return legacyTime?.toJsDate().setUTCHours(0, 0, 0, 0);
    }

    const projectKey = project.pk;
    const vehicleKey = project.pkLink;
    const projectName = project.projectConecned;
    if (!projectKey || !vehicleKey || !projectName) {
      throw new UserFacingError("The association is missing its vehicle or project reference.");
    }

    const selectedStatus = status?.trim();
    if (!selectedStatus) throw new UserFacingError("Select a projected status.");
    if (!startDate || !endDate) throw new UserFacingError("Enter both projection dates.");
    const startDay = startDate.toJsDate().getTime();
    const endDay = endDate.toJsDate().getTime();
    if (endDay < startDay) throw new UserFacingError("End date must be on or after start date.");

    const isPartial = selectedStatus.toLowerCase() === "functional partial";
    if (isPartial && (!operational || !OPERATIONAL_VALUES.includes(operational))) {
      throw new UserFacingError("Functional Partial requires 25%, 50%, or 75% Operational.");
    }
    const percentage = isPartial ? operational : undefined;

    const [allowedStatuses, projections, projectionHistory] = await Promise.all([
      Objects.search().hiddenVehicleManagementDropdownMapping()
        .filter(row => row.newStatus.exactMatch(selectedStatus))
        .orderBy(row => row.newStatus.asc()).takeAsync(1),
      Objects.search().vmVehicleProjectionByProject()
        .filter(row => row.projectPk.exactMatch(projectKey))
        .allAsync(),
      Objects.search().vmVehiclesProjectHistorization()
        .filter(row => Filters.and(
          row.hitorizationSource.exactMatch(PROJECTION_SOURCE),
          Filters.or(
            row.projectPk.exactMatch(projectKey),
            Filters.and(row.vehiclePk.exactMatch(vehicleKey), row.projectConcerned.exactMatch(projectName)),
          ),
        ))
        .allAsync(),
    ]);
    if (!allowedStatuses.length) throw new UserFacingError("The selected project status is not allowed.");

    // Older Gantt entries can lack an association key. A populated key takes precedence.
    const historyById = new Map<string, VmVehiclesProjectHistorization>();
    for (const record of projectionHistory) {
      if (!record.projectPk || record.projectPk === projectKey) historyById.set(record.primaryKey_, record);
    }

    function checkOverlap(first?: number, last?: number): void {
      if (first === undefined || last === undefined || last < first) {
        throw new UserFacingError("An existing projection has missing or invalid dates.");
      }
      if (startDay <= last && first <= endDay) {
        throw new UserFacingError("A projection already exists on the selected dates for this vehicle and project.");
      }
    }

    for (const projection of projections) {
      const linked = projection.historyRecordId ? historyById.get(projection.historyRecordId) : undefined;
      checkOverlap(
        calendarDay(projection.startDate ?? linked?.startDateProjection, linked?.statusStartTime),
        calendarDay(projection.endDate ?? linked?.endDateProjection, linked?.statusEndTime),
      );
      if (linked) historyById.delete(linked.primaryKey_);
    }
    for (const record of historyById.values()) {
      checkOverlap(
        calendarDay(record.startDateProjection, record.statusStartTime),
        calendarDay(record.endDateProjection, record.statusEndTime),
      );
    }

    const now = Timestamp.now();
    const key = Uuid.random();
    const projection = Objects.create().vmVehicleProjectionByProject(key);
    projection.projectPk = projectKey;
    projection.projectConcerned = projectName;
    projection.vehicleTitle = vehicleKey;
    projection.actionStatus = selectedStatus;
    projection.actionType = "Real";
    projection.projectionStatus = "Projection Status";
    projection.startDate = startDate;
    projection.endDate = endDate;
    projection.opertional = percentage;
    projection.creator = currentUser;
    projection.creationTimestamp = now;

    // The Gantt uses timestamps. End at the next midnight to include the whole end date.
    const history = Objects.create().vmVehiclesProjectHistorization(key);
    history.projectPk = projectKey;
    history.projectConcerned = projectName;
    history.vehiclePk = vehicleKey;
    history.vin = project.vin;
    history.status = selectedStatus;
    history.operational = percentage;
    history.hitorizationSource = PROJECTION_SOURCE;
    history.projectStatus = "Projection status";
    history.startDateProjection = startDate;
    history.endDateProjection = endDate;
    history.statusStartTime = Timestamp.fromJsDate(startDate.toJsDate());
    history.statusEndTime = Timestamp.fromJsDate(endDate.plusDays(1).toJsDate());
    history.creator = currentUser;
    history.user = currentUser;
    history.modificationTimestamp = now;
    projection.historyRecordId = history.primaryKey_;
    project.vmVehiclesProjectHistorizations.add(history);

    // With Action snapshot isolation, concurrent adds for this association conflict and revalidate on retry.
    project.modificationTimestamp = now;
  }
}
