import { describe, expect, it } from "vitest";
import { columnFormat, parseJson, parseNumber, parseText } from "./parse";

describe("parseNumber", () => {
  it.each([
    ["$1,234.50", 1234.5],
    ["(500)", -500],
    ["($1,200)", -1200],
    ["12%", 0.12],
    ["-3.5", -3.5],
    ["-$5", -5],
    ["€ 1.234,56", 1234.56],
    ["1,5", 1.5],
    ["1,234,567", 1234567],
    ["  42 ", 42],
    ["1e3", 1000],
    [".5", 0.5],
    [7, 7],
  ])("%s → %s", (input, expected) => {
    expect(parseNumber(input)).toBeCloseTo(expected as number, 10);
  });

  it.each(["", "abc", "2024-01", "2026-06-01", "1-2", "12/31/2024", "1,23,4", null, undefined, NaN, {}])(
    "%s → null",
    (input) => {
      expect(parseNumber(input)).toBeNull();
    },
  );
});

describe("parseText", () => {
  it("cleans currency, negatives and percents into numbers and records formats", () => {
    const ds = parseText('item,price,change\nA,"$1,234.50",12%\nB,(500),-3%\n', "t");
    expect(ds.columns).toEqual(["item", "price", "change"]);
    expect(ds.rows).toEqual([
      { item: "A", price: 1234.5, change: 0.12 },
      { item: "B", price: -500, change: -0.03 },
    ]);
    expect(columnFormat(ds, "price")).toEqual({ currency: true, percent: false });
    expect(columnFormat(ds, "change")).toEqual({ currency: false, percent: true });
  });

  it("de-duplicates and fills blank headers", () => {
    const ds = parseText("amount,amount,,amount_2\n1,2,3,4\n", "t");
    expect(new Set(ds.columns).size).toBe(4);
    expect(ds.columns[0]).toBe("amount");
    expect(ds.columns[1]).toBe("amount_2");
    expect(ds.columns[2]).toBe("column_3");
    expect(ds.columns[3]).toBe("amount_2_2");
    expect(ds.warnings.some((w) => /Duplicate/.test(w))).toBe(true);
    expect(ds.warnings.some((w) => /no header/.test(w))).toBe(true);
  });

  it("skips empty rows, trims strings and stores blanks as null", () => {
    const ds = parseText("name,qty\n  a  , 3 \n\n,,\n   \nb,\n", "t");
    expect(ds.rows).toEqual([
      { name: "a", qty: 3 },
      { name: "b", qty: null },
    ]);
  });

  it("parses TSV", () => {
    const ds = parseText("a\tb\n1\tx\n2\ty\n", "t");
    expect(ds.columns).toEqual(["a", "b"]);
    expect(ds.rows[1]).toEqual({ a: 2, b: "y" });
  });

  it("keeps a mostly-text column as strings", () => {
    const ds = parseText("code\nA1\n12\nB3\n", "t");
    expect(ds.rows.map((r) => r.code)).toEqual(["A1", "12", "B3"]);
  });

  it("keeps dates as strings", () => {
    const ds = parseText("month,v\n2024-01,1\n2024-02,2\n", "t");
    expect(ds.rows[0].month).toBe("2024-01");
  });

  it("detects a missing header row", () => {
    const ds = parseText("1,2\n3,4\n", "t");
    expect(ds.columns).toEqual(["column_1", "column_2"]);
    expect(ds.rows).toHaveLength(2);
  });

  it("errors on empty input", () => {
    expect(() => parseText("", "t")).toThrow();
    expect(() => parseText("a,b\n", "t")).toThrow(/no data rows/);
  });
});

describe("parseJson", () => {
  it("parses an array of objects (union of keys)", () => {
    const ds = parseJson('[{"a":1,"b":"$2"},{"a":"3","c":true}]', "j");
    expect(ds.columns).toEqual(["a", "b", "c"]);
    expect(ds.rows).toEqual([
      { a: 1, b: 2, c: null },
      { a: 3, b: null, c: "true" },
    ]);
  });

  it("parses {data: [...]}", () => {
    const ds = parseJson('{"meta":{"x":1},"data":[{"x":"12%"},{"x":"50%"}]}', "j");
    expect(ds.rows.map((r) => r.x)).toEqual([0.12, 0.5]);
  });

  it("rejects non-array JSON", () => {
    expect(() => parseJson('{"a":1}', "j")).toThrow();
    expect(() => parseJson("not json", "j")).toThrow(/invalid JSON/);
    expect(() => parseJson("[]", "j")).toThrow();
  });
});

describe("parseFile", () => {
  it("reads the first sheet of an XLSX workbook", async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.aoa_to_sheet([
      ["deal", "amount", "p"],
      ["A", 1000, 0.5],
      ["B", 2500, 0.25],
    ]);
    ws["B2"].z = '"$"#,##0';
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Deals");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["x"], [1]]), "Other");
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const { parseFile } = await import("./parse");
    const ds = await parseFile(new File([buf], "deals.xlsx"));
    expect(ds.name).toBe("deals");
    expect(ds.columns).toEqual(["deal", "amount", "p"]);
    expect(ds.rows[1]).toEqual({ deal: "B", amount: 2500, p: 0.25 });
    expect(columnFormat(ds, "amount")?.currency).toBe(true);
    expect(ds.warnings.some((w) => /first sheet/.test(w))).toBe(true);
  });

  it("reads JSON and CSV files by extension", async () => {
    const { parseFile } = await import("./parse");
    expect((await parseFile(new File(['{"data":[{"a":1}]}'], "x.json"))).rows).toEqual([{ a: 1 }]);
    expect((await parseFile(new File(["a\n1\n"], "x.csv"))).rows).toEqual([{ a: 1 }]);
  });
});
