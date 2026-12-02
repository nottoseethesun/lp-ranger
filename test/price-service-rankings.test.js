"use strict";

/**
 * @file test/price-service-rankings.test.js
 * @description The two rankings of the price services, as settings: what
 *   a ranking must be, which one is in force, and that a bad one is
 *   refused wherever it can come from.
 *
 *   The operator chooses the order LP Ranger asks its price services in,
 *   as two lists saved in bot-config.json's `global` section. Each names
 *   every service of its group once (src/lib/price-service-rankings.js),
 *   so the order is the operator's and the membership is not. With none
 *   saved, the list in bot-config-defaults.json is in force
 *   (src/lib/price-service-order.js).
 *
 *   A list that repeats or omits a service is refused at startup, in the
 *   operator's copy of the defaults file and in bot-config.json alike
 *   (src/lib/settings-check.js), and on a save from the dashboard, in
 *   the operator's words (src/lib/config-bounds.js). Each startup case
 *   builds an install of its own in a temporary folder, with an empty
 *   environment, so the machine running the suite cannot change the
 *   answer.
 */

const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  RANKINGS,
  RANKING_SETTINGS,
  SERVICE_NAMES,
  isRanking,
} = require("../src/lib/price-service-rankings");
const { rankingIn, rankingsIn } = require("../src/lib/price-service-order");
const { settingsProblems } = require("../src/lib/settings-check");
const { checkConfigValues } = require("../src/lib/config-bounds");
const { GLOBAL_KEYS } = require("../src/lib/bot-config-keys");
const SHIPPED = require("../app-config/app-defaults-for-user-configurable/bot-config-defaults.json");
const LABELS = require("../app-config/app-defaults-for-user-configurable/setting-labels.json");

const CURRENT_ONLY = "currentOnlyPriceServiceOrder";
const BOTH = "currentAndHistoricalPriceServiceOrder";

/** A ranking's services in the reverse of the shipped order. */
const reversed = (setting) => [...SHIPPED[setting]].reverse();

/** Lists that are not a ranking of `setting`'s services, each with why. */
function notRankings(setting) {
  const services = RANKINGS[setting];
  const bad = [
    ["names a service twice", [...services, services[0]]],
    ["omits a service", services.slice(1)],
    ["names a service of no ranking", [...services.slice(1), "nosuchservice"]],
    ["is not a list", services.join(",")],
  ];
  /*-
   *  One service in every place: as long as a ranking, so only the
   *  repeat gives it away. A ranking of one service has no such list.
   */
  if (services.length > 1)
    bad.push([
      "names one service in every place",
      services.map(() => services[0]),
    ]);
  return bad;
}

describe("a ranking of the price services", () => {
  it("names every service of its group once, in any order", () => {
    for (const setting of RANKING_SETTINGS) {
      assert.equal(isRanking(setting, SHIPPED[setting]), true, setting);
      assert.equal(isRanking(setting, reversed(setting)), true, setting);
      for (const [why, value] of notRankings(setting))
        assert.equal(isRanking(setting, value), false, `${setting} ${why}`);
    }
  });

  it("ranks each service in one ranking only, each with a name for messages", () => {
    const ranked = RANKING_SETTINGS.flatMap((setting) => RANKINGS[setting]);
    assert.equal(new Set(ranked).size, ranked.length, ranked.join(", "));
    assert.deepEqual([...ranked].sort(), Object.keys(SERVICE_NAMES).sort());
  });

  it("ships in bot-config-defaults.json, as a setting the dashboard can save", () => {
    for (const setting of RANKING_SETTINGS) {
      assert.ok(isRanking(setting, SHIPPED[setting]), setting);
      assert.ok(GLOBAL_KEYS.includes(setting), setting);
      assert.equal(typeof LABELS[setting].label, "string", setting);
    }
  });
});

describe("the ranking in force", () => {
  it("is the shipped one while none is saved", () => {
    for (const globalCfg of [undefined, {}, { [BOTH]: null }])
      assert.deepEqual(rankingIn(globalCfg, BOTH), SHIPPED[BOTH]);
  });

  it("is the saved one once the operator saves it", () => {
    assert.notDeepEqual(reversed(BOTH), SHIPPED[BOTH]);
    assert.deepEqual(
      rankingIn({ [BOTH]: reversed(BOTH) }, BOTH),
      reversed(BOTH),
    );
  });

  it("is the shipped one when what is saved is not a ranking", () => {
    for (const [why, value] of notRankings(BOTH))
      assert.deepEqual(rankingIn({ [BOTH]: value }, BOTH), SHIPPED[BOTH], why);
  });

  it("is answered for both rankings together", () => {
    assert.deepEqual(rankingsIn({ [BOTH]: reversed(BOTH) }), {
      [CURRENT_ONLY]: SHIPPED[CURRENT_ONLY],
      [BOTH]: reversed(BOTH),
    });
  });
});

describe("a bad ranking is refused at startup", () => {
  const dirs = [];
  after(() => {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  });

  /** The problems of an install with these files of its own. */
  function problemsOf({ defaultsCopy, botConfig }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "price-rankings-"));
    dirs.push(dir);
    const userDir = path.join(dir, "user-configurable");
    fs.mkdirSync(userDir);
    if (defaultsCopy !== undefined)
      fs.writeFileSync(
        path.join(userDir, "bot-config-defaults.json"),
        JSON.stringify(defaultsCopy),
      );
    const botConfigFile = path.join(userDir, "bot-config.json");
    if (botConfig !== undefined)
      fs.writeFileSync(botConfigFile, JSON.stringify(botConfig));
    return settingsProblems({
      userDir,
      envFile: path.join(dir, ".env"),
      botConfigFile,
      recordsFile: path.join(dir, "position-records.json"),
      env: {},
    });
  }

  /** Assert one problem names the file, the setting and its services. */
  function refused(problems, file, setting) {
    const found = problems.filter(
      (p) =>
        p.includes(file) &&
        p.includes(setting) &&
        p.includes(RANKINGS[setting].join(", ")),
    );
    assert.equal(found.length, 1, problems.join("\n"));
  }

  it("in bot-config.json, naming the setting and its services", () => {
    for (const setting of RANKING_SETTINGS)
      for (const [why, value] of notRankings(setting)) {
        const problems = problemsOf({
          botConfig: { global: { [setting]: value } },
        });
        refused(problems, "bot-config.json", setting);
        assert.equal(problems.length, 1, `${setting} ${why}`);
      }
  });

  it("in the operator's copy of bot-config-defaults.json", () => {
    for (const [why, value] of notRankings(BOTH)) {
      const problems = problemsOf({ defaultsCopy: { [BOTH]: value } });
      refused(problems, "bot-config-defaults.json", BOTH);
      assert.equal(problems.length, 1, why);
    }
  });

  it("while a list in another order starts", () => {
    assert.deepEqual(
      problemsOf({
        defaultsCopy: { [BOTH]: reversed(BOTH) },
        botConfig: { global: { [BOTH]: reversed(BOTH) } },
      }),
      [],
    );
  });
});

describe("a bad ranking is refused on a save", () => {
  it("in the operator's words, naming the setting as the dashboard does", () => {
    for (const setting of RANKING_SETTINGS)
      for (const [why, value] of notRankings(setting)) {
        const bad = checkConfigValues({ [setting]: value });
        assert.equal(bad.key, setting, why);
        assert.ok(bad.message.startsWith(LABELS[setting].label), bad.message);
        for (const service of RANKINGS[setting])
          assert.ok(bad.message.includes(SERVICE_NAMES[service]), bad.message);
        assert.ok(bad.message.includes(JSON.stringify(value)), bad.message);
      }
  });

  it("while a list in another order is saved, and null clears the choice", () => {
    for (const setting of RANKING_SETTINGS) {
      assert.equal(checkConfigValues({ [setting]: reversed(setting) }), null);
      assert.equal(checkConfigValues({ [setting]: null }), null);
    }
  });
});
