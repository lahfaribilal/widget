import { VehicleManagementByProjectTable1, VmVehicleManagementMain } from "@custom-widget/sdk";
import { defineConfig } from "@osdk/widget.client";

export default defineConfig({
  id: "commissioning",
  name: "Commissioning",
  description: "Commissioning dates and delivery assessment by vehicle and project",
  type: "workshop",
  parameters: {
    filteredVehicles: {
      displayName: "Home filtered vehicle population",
      type: "objectSet",
      allowedType: VmVehicleManagementMain,
    },
    selectedProjects: { displayName: "Home selected projects", type: "array", subType: "string" },
    selectedStatuses: { displayName: "Home selected statuses", type: "array", subType: "string" },
    population: {
      displayName: "Vehicle-project population",
      type: "objectSet",
      allowedType: VehicleManagementByProjectTable1,
    },
    today: { displayName: "Today reference (YYYY-MM-DD)", type: "string" },
    selectedVehicleKey: { displayName: "Selected vehicle key", type: "string" },
    selectedProjectKey: { displayName: "Selected vehicle-project key", type: "string" },
  },
  events: {
    openVehicleProject: {
      displayName: "Open Vehicle Project",
      parameterUpdateIds: ["selectedVehicleKey", "selectedProjectKey"],
    },
  },
});
