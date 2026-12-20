import { VehicleManagementByProjectTable1, VmVehicleManagementMain } from "@custom-widget/sdk";
import { defineConfig } from "@osdk/widget.client";

export default defineConfig({
  id: "commissioning",
  name: "Commissioning",
  description: "Commissioning dates and delivery assessment by vehicle and project",
  type: "workshop",
  parameters: {
    matchingAssociations: { displayName: "Matching vehicle-project associations", type: "objectSet", allowedType: VehicleManagementByProjectTable1 },
    baseVehicles: { displayName: "Base vehicles (before shared filters)", type: "objectSet", allowedType: VmVehicleManagementMain },
    filterState: { displayName: "Shared filter state (JSON)", type: "string" },
    vehicleIdentifier: { displayName: "Vehicle identifier preference", type: "string" },
    unfinishedOnly: { displayName: "Only unfinished commissioning preference", type: "boolean" },
    selectedProjectName: { displayName: "Software configuration project name", type: "string" },
    selectedVin: { displayName: "Software configuration VIN", type: "string" },
  },
  events: {
    commissioningSaved: { displayName: "Commissioning saved", parameterUpdateIds: [] },
    vehicleIdentifierChanged: { displayName: "Vehicle identifier changed", parameterUpdateIds: ["vehicleIdentifier"] },
    unfinishedOnlyChanged: { displayName: "Only unfinished commissioning changed", parameterUpdateIds: ["unfinishedOnly"] },
    filterStateChanged: { displayName: "Shared filters changed", parameterUpdateIds: ["filterState"] },
    openVehicleProject: {
      displayName: "Open Vehicle Project",
      parameterUpdateIds: ["selectedProjectName", "selectedVin"],
    },
  },
});
