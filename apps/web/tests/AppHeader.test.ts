import {describe, expect, it} from "vitest";
import {accountMenuItems} from "../src/AppHeader";
import {settingsTabsForRole} from "../src/SettingsModal";

describe("app header settings", () => {
    it.each(["ADMIN", "REVIEWER", "VIEWER"] as const)("keeps only logout in the account dropdown for %s", role => {
        const items = accountMenuItems({id: "user", username: "user", role});
        const actions = items.flatMap(item => item && "key" in item && item.key !== "account" ? [item.key] : []);
        expect(actions).toEqual(["logout"]);
    });
    it("shows account and system settings to administrators", () => {
        expect(settingsTabsForRole("ADMIN")).toEqual(["password", "users", "opencode", "matrix"])
    });

    it("shows only password settings to non-administrators", () => {
        expect(settingsTabsForRole("REVIEWER")).toEqual(["password"]);
        expect(settingsTabsForRole("VIEWER")).toEqual(["password"])
    })
});
