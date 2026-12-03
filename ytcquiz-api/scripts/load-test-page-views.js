#!/usr/bin/env node
/**
 * Load test cho POST /api/page-views.
 * Mặc định chỉ chạy localhost. Không chạy trên production/Atlas nếu chưa được phép.
 *
 * Ví dụ:
 *   node scripts/load-test-page-views.js --requests 300 --concurrency 40
 *   node scripts/load-test-page-views.js --base-url https://api.example.com --allow-external --requests 300
 */
const DEFAULT_BASE_URL = 'http://localhost:3000';
const DEFAULT_PAGE = 'load-test/page.html';

function readOptions(argv) {
  const options = {
    baseUrl: DEFAULT_BASE_URL,
    page: DEFAULT_PAGE,
    requests: 300,
    concurrency: 40,
    timeoutMs: 10000,
    allowExternal: false
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--allow-external') options.allowExternal = true;
    else if (arg === '--base-url') options.baseUrl = next, i += 1;
    else if (arg === '--page') options.page = next, i += 1;
    else if (arg === '--requests') options.requests = Number(next), i += 1;
    else if (arg === '--concurrency') options.concurrency = Number(next), i += 1;
    else if (arg === '--timeout-ms') options.timeoutMs = Number(next), i += 1;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/load-test-page-views.js [options]');
      console.log('  --base-url URL       API base, default http://localhost:3000');
      console.log('  --page PATH          page slug, default load-test/page.html');
      console.log('  --requests N         total POST requests, default 300');
      console.log('  --concurrency N      simultaneous requests, default 40');
      console.log('  --timeout-ms N       per-request timeout, default 10000');
      console.log('  --allow-external     required when base URL is not localhost');
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  options.baseUrl = String(options.baseUrl || '').replace(/\/+$/, '');
  options.page = String(options.page || '').replace(/^\/+/, '');
  if (!Number.isInteger(options.requests) || options.requests < 1 || options.requests > 10000) throw new Error('--requests phải trong khoảng 1..10000');
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 200) throw new Error('--concurrency phải trong khoảng 1..200');
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 100 || options.timeoutMs > 120000) throw new Error('--timeout-ms không hợp lệ');
  return options;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
}

async function main() {
  const options = readOptions(process.argv);
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(options.baseUrl);
  if (!isLocal && !options.allowExternal) {
    throw new Error('Để tránh vô tình bắn tải production, URL ngoài localhost cần thêm --allow-external.');
  }
  if (!globalThis.fetch) throw new Error('Cần Node.js 20+ vì script dùng fetch tích hợp.');

  const endpoint = `${options.baseUrl}/api/page-views`;
  const latencies = [];
  const statusCounts = new Map();
  let completed = 0;
  let nextRequest = 0;
  const startedAt = Date.now();

  async function oneRequest(index) {
    const begin = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page: options.page }),
        signal: controller.signal
      });
      const elapsed = performance.now() - begin;
      latencies.push(elapsed);
      statusCounts.set(response.status, (statusCounts.get(response.status) || 0) + 1);
      return { index, status: response.status };
    } catch (error) {
      const elapsed = performance.now() - begin;
      latencies.push(elapsed);
      const label = error.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR';
      statusCounts.set(label, (statusCounts.get(label) || 0) + 1);
      return { index, status: label };
    } finally {
      clearTimeout(timer);
      completed += 1;
    }
  }

  async function worker() {
    while (true) {
      const index = nextRequest++;
      if (index >= options.requests) return;
      await oneRequest(index);
    }
  }

  console.log(`Load test: ${options.requests} POSTs, concurrency=${options.concurrency}`);
  console.log(`Target: ${endpoint}`);
  console.log(`Page: ${options.page}`);
  await Promise.all(Array.from({ length: Math.min(options.concurrency, options.requests) }, worker));

  const elapsedMs = Date.now() - startedAt;
  const success = (statusCounts.get(200) || 0) + (statusCounts.get(201) || 0);
  console.log('\nKết quả:');
  console.log(`  completed: ${completed}/${options.requests}`);
  console.log(`  duration: ${(elapsedMs / 1000).toFixed(2)}s`);
  console.log(`  throughput: ${(options.requests / Math.max(elapsedMs / 1000, 0.001)).toFixed(2)} req/s`);
  console.log(`  success (2xx): ${success}`);
  console.log(`  p50 latency: ${percentile(latencies, 0.50).toFixed(1)} ms`);
  console.log(`  p95 latency: ${percentile(latencies, 0.95).toFixed(1)} ms`);
  console.log(`  p99 latency: ${percentile(latencies, 0.99).toFixed(1)} ms`);
  console.log('  status:');
  for (const [status, count] of [...statusCounts.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
    console.log(`    ${status}: ${count}`);
  }
  console.log('\nLưu ý: API hiện giới hạn 120 request/phút/IP; nhiều 429 là kết quả đúng của rate limit, không phải lỗi MongoDB.');
}

main().catch(error => {
  console.error(`Load test thất bại: ${error.message}`);
  process.exitCode = 1;
});
