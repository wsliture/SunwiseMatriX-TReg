import {describe, expect, it} from "vitest";
import {accountMenuItems} from "../src/AppHeader";
import {settingsTabsForRole} from "../src/SettingsModal";

describe("app header settings", () => {
    it.each(["ADMIN", "REVIEWER", "VIEWER"] as const)("shows one system configuration entry to %s", role => {
        const items = accountMenuItems({id: "user", username: "user", role});
        const actions = items.flatMap(item => item && "key" in item && item.key !== "account" ? [item.key] : []);
        expect(actions).toEqual(["settings", "logout"]);
        expect(items).toContainEqual(expect.objectContaining({key: "settings", label: "系统配置"}));
    });
    it("shows account and system settings to administrators", () => {
        expect(settingsTabsForRole("ADMIN")).toEqual(["password", "users", "opencode", "matrix"])
    });

    it("shows only password settings to non-administrators", () => {
        expect(settingsTabsForRole("REVIEWER")).toEqual(["password"]);
        expect(settingsTabsForRole("VIEWER")).toEqual(["password"])
    })
});
