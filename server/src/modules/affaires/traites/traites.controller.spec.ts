import { Permission } from "../../../config/permissions.config";
import { PERMISSIONS_KEY } from "../../../common/decorators/permissions.decorator";
import { TraitesController } from "./traites.controller";

describe("TraitesController.calculateDistribution", () => {
  it("requires update permission because the operation persists calculations", () => {
    const handler = Object.getOwnPropertyDescriptor(
      TraitesController.prototype,
      "calculateDistribution",
    )?.value;

    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([
      Permission.AFFAIRES_UPDATE,
    ]);
  });
});
