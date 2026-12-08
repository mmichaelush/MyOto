import { expect, test } from "vitest";
import { auditModelEngineLinks } from "../../scripts/audit-model-engine-links.mjs";

test("counts exact links and reports absent or ambiguous source keys without leaking them", () => {
  const report = auditModelEngineLinks(
    {
      makes: [
        {
          id: "fictional-make",
          models: [
            {
              id: "fictional-model",
              records: [
                { id: "qualified-a", year: 2020 },
                { id: "qualified-b", year: 2020 },
                { id: "ambiguous-a", year: 2021 },
                { id: "ambiguous-a", year: 2022 },
              ],
            },
          ],
        },
      ],
    },
    {
      entries: [
        [
          "AA1",
          [
            ["qualified-a", 3],
            ["qualified-b", 2],
            ["ambiguous-a", 4],
            ["qualified-a ", 5],
          ],
        ],
        [" aa1 ", [["qualified-a", 12]]],
        [
          "BB1",
          [
            ["qualified-b", 1],
            ["qualified-b", 0],
          ],
        ],
      ],
    },
  );
  expect(report.catalog).toMatchObject({
    variantRecords: 4,
    distinctVariantIds: 3,
    ambiguousVariantIds: 1,
    modelYearPaths: 3,
    linkedModelYearPaths: 1,
    unlinkedModelYearPaths: 2,
  });
  expect(report.engine).toMatchObject({
    positiveCodeVariantEntriesIncludingDuplicates: 5,
    distinctCodeVariantKeys: 5,
    resolvedEntries: 3,
    missingEntries: 1,
    ambiguousEntries: 1,
    distinctMissingVariantIds: 1,
    distinctAmbiguousVariantIds: 1,
    observationDenominatorIncludingDuplicates: 15,
    missingObservations: 5,
    ambiguousObservations: 4,
    invalidCodes: 1,
    invalidEntries: 1,
  });
  expect(report.sourceJoin).toEqual({ distinctModelYearCodePairs: 2 });
  expect(JSON.stringify(report)).not.toMatch(/fictional|qualified-a|AA1|BB1/);
});

test("separates duplicate entries and codes from distinct pair denominators", () => {
  const report = auditModelEngineLinks(
    { makes: [] },
    {
      entries: [
        [
          "AA1",
          [
            ["fictional-key", 1],
            ["fictional-key", 2],
          ],
        ],
        ["AA1", [["fictional-key", 3]]],
      ],
    },
  );
  expect(report.engine).toMatchObject({
    duplicateCodes: 1,
    duplicateEntries: 2,
    positiveCodeVariantEntriesIncludingDuplicates: 3,
    distinctCodeVariantKeys: 1,
    missingEntries: 3,
    missingObservations: 6,
  });
});

test("rejects malformed and duplicate route identifiers", () => {
  const make = { id: "valid-make", models: [] };
  expect(() =>
    auditModelEngineLinks({ makes: [make, make] }, { entries: [] }),
  ).toThrow(/make route/);
  expect(() =>
    auditModelEngineLinks(
      { makes: [{ id: "unsafe/path", models: [] }] },
      { entries: [] },
    ),
  ).toThrow(/make route/);
  expect(() =>
    auditModelEngineLinks(
      { makes: [{ ...make, models: [{ id: "unsafe/path", records: [] }] }] },
      { entries: [] },
    ),
  ).toThrow(/model route/);
});
