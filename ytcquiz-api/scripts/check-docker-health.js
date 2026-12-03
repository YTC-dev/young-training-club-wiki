#!/usr/bin/env node
const { execFileSync } = require('node:child_process');

const expected = new Set(['mongo', 'redis', 'backend']);

function parseComposePs(output) {
  return output.trim().split(/\r?\n/).filter(Boolean).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

async function main() {
  let rows;
  try {
    const output = execFileSync('docker', ['compose', 'ps', '-a', '--format', 'json'], { encoding: 'utf8' });
    rows = parseComposePs(output);
  } catch (error) {
    throw new Error(`Không chạy được docker compose ps. Hãy cài/bật Docker Desktop: ${error.message}`);
  }

  const byService = new Map(rows.map((row) => [row.Service || row.service, row]));
  const failures = [];
  for (const service of expected) {
    const row = byService.get(service);
    const state = String(row?.State || row?.state || '').toLowerCase();
    const health = String(row?.Health || row?.health || '').toLowerCase();
    console.log(`${service}: state=${state || 'missing'} health=${health || 'not-reported'}`);
    if (!row || state !== 'running' || (service !== 'backend' && health !== 'healthy') || (service === 'backend' && health && health !== 'healthy')) {
      failures.push(service);
    }
  }

  try {
    const response = await fetch('http://localhost:3000/health');
    const health = await response.json();
    console.log(`backend /health: ${JSON.stringify(health)}`);
    if (!response.ok || health.database !== 'connected' || health.pageViewsDatabase !== 'connected' || health.redis !== 'connected') {
      failures.push('backend /health');
    }
  } catch (error) {
    failures.push('backend /health');
    console.error(`backend /health: không truy cập được (${error.message})`);
  }

  if (failures.length) {
    console.error(`\nHealth check FAILED: ${failures.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  console.log('\nHealth check PASSED: MongoDB, Redis và backend đều healthy.');
}

main().catch((error) => {
  console.error(`Health check FAILED: ${error.message}`);
  process.exitCode = 1;
});
