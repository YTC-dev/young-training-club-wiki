const assert = require('node:assert/strict');
const test = require('node:test');
const { app } = require('../server');

function findGetHandler(path) {
  const layer = app._router.stack.find((item) => item.route && item.route.path === path);
  assert.ok(layer, `Không tìm thấy route ${path}`);
  const methodLayer = layer.route.stack.find((item) => item.method === 'get');
  assert.ok(methodLayer, `Không tìm thấy GET handler ${path}`);
  return methodLayer.handle;
}

async function invokeGet(path) {
  const handler = findGetHandler(path);
  const result = { statusCode: 200, headers: {}, body: undefined };
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(name, value) {
      result.headers[name.toLowerCase()] = value;
      return this;
    },
    json(payload) {
      result.body = payload;
      result.statusCode = this.statusCode;
      return this;
    },
    end(payload) {
      result.body = String(payload || '');
      result.statusCode = this.statusCode;
      return this;
    }
  };
  const next = (error) => { if (error) throw error; };
  await handler({}, response, next);
  return result;
}

test('GET /health returns the database and Redis status shape', async () => {
  const result = await invokeGet('/health');
  assert.ok([200, 503].includes(result.statusCode));
  assert.equal(result.body.ok, result.statusCode === 200);
  assert.ok(['connected', 'disconnected', 'disabled'].includes(result.body.database));
  assert.ok(['connected', 'disconnected'].includes(result.body.pageViewsDatabase));
  assert.ok(['connected', 'disabled-or-disconnected'].includes(result.body.redis));
});

test('GET /metrics returns Prometheus text format and custom YTC metrics', async () => {
  const result = await invokeGet('/metrics');
  assert.equal(result.statusCode, 200);
  assert.match(result.headers['content-type'], /text\/plain/);
  assert.match(result.body, /ytc_http_requests_total/);
  assert.match(result.body, /ytc_http_request_duration_seconds/);
  assert.match(result.body, /ytc_redis_ready/);
  assert.match(result.body, /ytc_pageview_flushes_total/);
});
