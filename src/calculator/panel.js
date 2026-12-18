// Everything the result strip, lede, summary and fine print display, as plain data.
// Pure, so the wording and the "dollar lines add up to the total" rule are unit-tested
// and the React components only lay it out.

import { ALSO, QUESTIONS, SUMMARY_PHRASES } from "./config.js";
import { effectiveChoices, computeResult, verdict, basis, monthlyTotal } from "./model.js";
import {
  formatRate, movePhrase, formatDollars, signedDollars, roundToStep, allocateRounded,
  barGeometry, monthLabel, joinAnd,
} from "./format.js";

const UNAVAILABLE = "Average household figures are not available right now.";

const AVERAGE_LEAD = "The average U.S. household pays";

/**
 * "About $1,450 more a year", "About $120 less a year", "About the same as a year ago".
 * total is already rounded to $50. `lower` starts with "about", for the Average state,
 * where the amount continues the lead-in "The average U.S. household pays".
 */
export function answerSentence(total, { lower = false } = {}) {
  const about = lower ? "about" : "About";
  if (total > 0) return `${about} ${formatDollars(total)} more a year`;
  if (total < 0) return `${about} ${formatDollars(total)} less a year`;
  return `${about} the same as a year ago`;
}

/**
 * Everything the result strip says, plus every line as rounded dollars. `main` holds the
 * lines other than Everything else, largest dollars first, and `rest` holds Everything
 * else; the family cards regroup them (cards.js) and the .xlsx personal sheet reads them
 * as they are (src/tabs/workbook.js).
 * @param {object} p
 * @param {"average"|"personal"} p.mode
 * @param {object[]|null} p.rows  personalRows() or averageRows() output; null = basket unusable
 * @param {number|null} p.headlinePct  data.headline.yoy
 * @param {number|null} [p.exShelterPct]  data.lines.exShelter.yoy, the owners' yardstick
 * @param {string|null} p.referenceMonth  "YYYY-MM"
 * @param {object} p.answers
 */
export function panelModel({ mode, rows, headlinePct, exShelterPct = null, referenceMonth, answers }) {
  const personal = mode === "personal";
  // Average says "average household" once, in the answer's lead-in (spec revision 5).
  const title = personal
    ? `Your costs vs. ${monthLabel(referenceMonth, -1)}`
    : `Compared with ${monthLabel(referenceMonth, -1)}`;
  const nationalLine = headlinePct == null ? "" : `Prices overall ${movePhrase(headlinePct)}.`;
  const empty = { title, compare: null, verdict: null, basis: null, main: [], rest: null, bars: personal };

  if (rows == null) return { ...empty, answer: UNAVAILABLE, ratesLine: nationalLine, zero: false };

  const result = computeResult(rows);
  const basisText = personal ? basis(answers) : null;
  const mixedMonths = personal && rows.some(r => r.stale && r.monthly > 0);
  const freshness = mixedMonths ? "Provisional estimate — includes older price data, not a complete current-month comparison." : null;

  if (result.totalAnnual === 0) {
    const dataMissing = result.lines.length === 0 && result.excluded.some((r) => r.missing === "data");
    return {
      ...empty, basis: basisText, zero: true,
      answer: dataMissing ? "Price data is not available right now." : "Enter your monthly amounts to see your estimate.",
      ratesLine: nationalLine,
    };
  }

  const total = roundToStep(result.totalExtra, 50);
  // Average keeps the full sentence in `answer`, so the live region and the .xlsx read
  // whole; the strip lays it out as `answerLead` over the lowercase amount.
  const answerLead = personal ? null : AVERAGE_LEAD;
  const answer = personal ? answerSentence(total) : `${AVERAGE_LEAD} ${answerSentence(total, { lower: true })}`;
  // The national rate counts what owners would pay to rent their own home, a cost
  // owners never pay in cash, so owners are measured against prices other than housing.
  const home = personal ? effectiveChoices(answers).home : null;
  const owner = (home === "owned" || home === "mortgage") && exShelterPct != null;
  const yard = owner
    ? { pct: exShelterPct, line: `Prices other than housing ${movePhrase(exShelterPct)}.`, name: "prices other than housing", label: "Outside housing" }
    : { pct: headlinePct, line: nationalLine, name: "the national rate", label: "National" };
  const ratesLine = personal && result.rate != null
    ? `${mixedMonths ? 'Provisional estimate' : 'Your costs'} ${movePhrase(result.rate)}. ${yard.line}`.trim()
    : nationalLine;

  const dollars = allocateRounded(result.lines.map((l) => l.extra), total);
  const bars = barGeometry(result.lines.map((l) => l.extra));
  const display = result.lines.map((l, i) => ({
    id: l.id,
    label: l.label,
    note: l.note,
    quiet: l.id === "rest",
    rateText: formatRate(l.rate, { fixed: l.id === "mortgage" }),
    dollars: dollars[i],
    dollarText: l.extra !== 0 && Math.abs(l.extra) < 5 ? "under $10" : signedDollars(dollars[i]),
    bar: bars[i],
    abs: Math.abs(l.extra),
    order: i,
  }));
  const main = display
    .filter((r) => !r.quiet)
    .sort((a, b) => b.abs - a.abs || a.order - b.order);
  const rest = display.find((r) => r.quiet) ?? null;

  let compare = null;
  if (personal && !mixedMonths && result.rate != null && yard.pct != null) {
    const [you, us] = barGeometry([result.rate, yard.pct]);
    compare = {
      you: { text: formatRate(result.rate), bar: you },
      us: { text: formatRate(yard.pct), bar: us },
      usLabel: yard.label,
    };
  }

  return {
    ...empty,
    answer,
    answerLead,
    ratesLine,
    zero: false,
    total,
    compare,
    verdict: personal && !mixedMonths ? verdict(result, yard.pct, yard.name) : null,
    basis: basisText,
    ...(freshness ? { freshness } : {}),
    main,
    rest,
  };
}

/** The lede under the headline. Returning visitors see the folded one-liner. */
export function ledeText({ headlinePct, referenceMonth, returning }) {
  const month = monthLabel(referenceMonth);
  if (returning) return `Updated with ${month} prices.`;
  const first = headlinePct == null ? "" : `Prices overall ${movePhrase(headlinePct)} in the year to ${month}. `;
  return `${first}How much that costs you depends on how you live. Answer four questions to see your estimate.`;
}

/** "Rent, gas car, natural gas heat, health insurance through work. Paying for daycare. About $3,950 a month." */
export function summaryText(answers, rows) {
  const choices = effectiveChoices(answers);
  const phrases = QUESTIONS.map((q) => SUMMARY_PHRASES[q.id][choices[q.id]]).join(", ");
  let s = `${phrases[0].toUpperCase()}${phrases.slice(1)}.`;
  const also = ALSO.filter((a) => answers.also[a.id]).map((a) => a.phrase);
  if (also.length > 0) s += ` Paying for ${joinAnd(also)}.`;
  return `${s} About ${formatDollars(roundToStep(monthlyTotal(rows), 50))} a month.`;
}

/** Fine-print sentences under the panel: source month, stale values, missing data, yoyGap. */
export function finePrint({ mode, rows, data }) {
  const out = [
    `Estimates based on BLS consumer price data for ${monthLabel(data.referenceMonth)}. Dollar amounts are rounded.`,
  ];
  const list = rows ?? [];
  if (mode === "average") {
    if (list.some((r) => r.stale)) out.push("Using the last known value for the average household.");
  } else {
    const stale = list.filter((r) => r.stale).map((r) => r.label.toLowerCase());
    if (stale.length > 0) out.push(`Using the last known value for ${joinAnd(stale)}.`);
    if (data.basket.personalRestSourceGap === "bls-car-insurance-2025-11" || data.lines.carIns?.sourceGap === "bls-car-insurance-2025-11") {
      out.push("BLS did not publish a November 2025 motor vehicle insurance index. The November 2026 annual insurance change and a fully current personal Everything else rate cannot be calculated; older estimates are not November 2026 observations.");
    }
    const missing = list.filter((r) => r.missing === "data").map((r) => r.label.toLowerCase());
    if (missing.length > 0) {
      out.push(`No recent price data for ${joinAnd(missing)}, so ${missing.length === 1 ? "it is" : "they are"} left out.`);
    }
  }
  if (data.yoyGap) {
    out.push(
      `The newest price data is for ${data.yoyGap.latestMonthLabel}, but no figures were published for ${data.yoyGap.missingMonthLabel}, so these estimates use ${monthLabel(data.referenceMonth)}.`,
    );
  }
  return out;
}
