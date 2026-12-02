import type { Finding } from '../types.js';

const PENALTY: Record<Finding['severity'], number> = { critical: 40, high: 15, medium: 7, low: 3 };
const ORDER: Finding['severity'][] = ['critical', 'high', 'medium', 'low'];

/** A store where customers cannot buy is never better than "bad", whatever else is fine. */
const CRITICAL_CAP = 40;

export function score(findings: Finding[]): number {
  const raw = Math.max(0, 100 - findings.reduce((sum, f) => sum + PENALTY[f.severity], 0));
  return findings.some((f) => f.severity === 'critical') ? Math.min(raw, CRITICAL_CAP) : raw;
}

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));
}
