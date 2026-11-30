import { PROGRESS_SEAL_REGEX } from './ledger.js';

// Keep cumulative chapter numbering for large summaries. Source file cursors
// live on the same worldbook entry and are saved atomically with its content.
export function summaryFileRanges(entry, story, chatFile) {
  if (entry?.memorySummaryFiles?.version === 1) return structuredClone(entry.memorySummaryFiles);
  const total = Number(entry?.content?.match(PROGRESS_SEAL_REGEX)?.[1] || 0);
  const first = Object.keys(story?.files || {})[0] || chatFile;
  return { version: 1, ranges: total ? [{ file: first, localStart: 1, globalStart: 1, count: total }] : [] };
}

export function fileSummaryProgress(entry, story, chatFile) {
  const total = Number(entry?.content?.match(PROGRESS_SEAL_REGEX)?.[1] || 0);
  const ranges = summaryFileRanges(entry, story, chatFile).ranges;
  let through = story?.files?.[chatFile]?.restoredThrough || 0;
  for (const range of ranges) {
    if (range.file !== chatFile) continue;
    const count = Math.max(0, Math.min(range.count, total - range.globalStart + 1));
    if (range.localStart === through + 1) through += count;
  }
  return through;
}

export function appendSummaryFileRange(entry, story, chatFile, start, end) {
  const total = Number(entry?.content?.match(PROGRESS_SEAL_REGEX)?.[1] || 0);
  const result = summaryFileRanges(entry, story, chatFile);
  // Respect a manually rolled-back progress seal, including on another file.
  result.ranges = result.ranges.map(range => ({ ...range, count: Math.max(0, Math.min(range.count, total - range.globalStart + 1)) })).filter(range => range.count > 0);
  result.ranges.push({ file: chatFile, localStart: start, globalStart: total + 1, count: end - start + 1 });
  return result;
}
