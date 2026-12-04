const chalk = require('chalk');
const { v4: uuidv4 } = require('uuid');
const UAParser = require('ua-parser-js');

// Utility to mask sensitive data
function maskSensitive(body) {
  if (!body) return body;
  const sensitive = ['password', 'token', 'secret', 'refresh_token', 'access_token', 'authorization', 'csrf', 'api_key'];
  const str = typeof body === 'string' ? body : JSON.stringify(body);
  let masked = str;
  sensitive.forEach(key => {
    const regex = new RegExp(`"${key}"\\s*:\\s*"[^"]*"`, 'gi');
    masked = masked.replace(regex, `"${key}":"[REDACTED]"`);
  });
  try { return JSON.parse(masked); } catch { return masked; }
}

function getClientInfo(req) {
  const parser = new UAParser(req.headers['user-agent'] || '');
  const ua = parser.getResult();
  return {
    browser: ua.browser.name || 'Unknown',
    browserVersion: ua.browser.version || '',
    os: ua.os.name || 'Unknown',
    osVersion: ua.os.version || '',
    device: ua.device.type || 'desktop',
    deviceModel: ua.device.model || '',
  };
}

function getDuration(start) {
  const diff = Date.now() - start;
  return diff < 1000 ? `${diff}ms` : `${(diff / 1000).toFixed(2)}s`;
}

function getStatusColor(status) {
  if (status >= 200 && status < 300) return chalk.green;
  if (status >= 300 && status < 400) return chalk.yellow;
  if (status >= 400 && status < 500) return chalk.red;
  if (status >= 500) return chalk.red.bgWhite;
  return chalk.white;
}

function getMethodColor(method) {
  const colors = {
    GET: chalk.blue,
    POST: chalk.yellow,
    PUT: chalk.magenta,
    PATCH: chalk.cyan,
    DELETE: chalk.red,
    HEAD: chalk.gray,
    OPTIONS: chalk.gray,
  };
  return colors[method] || chalk.white;
}

function formatTimestamp() {
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istTime = new Date(now.getTime() + istOffset);
  return istTime.toISOString().replace('T', ' ').slice(0, 19) + ' IST';
}

// Request ID middleware
function requestId(req, res, next) {
  req.id = uuidv4();
  res.setHeader('X-Request-Id', req.id);
  next();
}

// Main logger middleware
function apiLogger(req, res, next) {
  const start = Date.now();
  const reqId = req.id || uuidv4();
  req.id = reqId;

  // Capture request details
  const method = req.method;
  const url = req.originalUrl || req.url;
  const route = req.route ? req.route.path : url;
  const query = req.query;
  const params = req.params;
  const clientInfo = getClientInfo(req);
  const ip = req.ip || req.connection.remoteAddress || 'unknown';
  const body = req.body ? maskSensitive(req.body) : undefined;

  // Capture user info
  const user = req.user || null;
  const username = user ? user.username : 'guest';
  const userId = user ? user.id : null;
  const discordId = user ? user.discord_id : null;
  const sessionId = req.session ? req.session.id : null;

  let responseBody = null;
  const originalSend = res.send;
  res.send = function(data) {
    responseBody = data;
    return originalSend.call(this, data);
  };

  res.on('finish', () => {
    const status = res.statusCode;
    const statusText = res.statusMessage || '';
    const duration = getDuration(start);

    const timeStr = chalk.cyan(formatTimestamp()); // FIXED: added '='
    const methodColored = getMethodColor(method)(method.padEnd(6));
    const statusColored = getStatusColor(status)(status);
    const durationColored = chalk.cyan(duration.padStart(7));
    const routeColored = chalk.magenta(route);
    const userColored = username !== 'guest' ? chalk.blue(username) : chalk.gray('guest');
    const userIdStr = userId ? chalk.yellow(`(ID:${userId})`) : '';
    const ipColored = chalk.green(ip.padEnd(15));
    const deviceColored = chalk.gray(`${clientInfo.browser} ${clientInfo.os}`);

    if (status < 400) {
      console.log(
        `${timeStr} ${methodColored} ${statusColored} ${durationColored} ${routeColored} ${userColored}${userIdStr} ${ipColored} ${deviceColored}`
      );
    } else {
      console.log(chalk.red.bold('\n❌ API ERROR'));
      console.log(chalk.gray('═'.repeat(70)));
      console.log(` ${chalk.cyan('🕒 Time')}      : ${formatTimestamp()}`);
      console.log(` ${chalk.cyan('📥 Method')}    : ${method}`);
      console.log(` ${chalk.cyan('🌐 Route')}     : ${route}`);
      if (Object.keys(params).length) console.log(` ${chalk.cyan('📌 Params')}    : ${JSON.stringify(params)}`);
      if (Object.keys(query).length) console.log(` ${chalk.cyan('❓ Query')}     : ${JSON.stringify(query)}`);
      console.log(` ${chalk.cyan('👤 User')}      : ${username}${userIdStr}`);
      if (discordId) console.log(` ${chalk.cyan('🎮 Discord')}   : ${chalk.cyan(discordId)}`);
      if (sessionId) console.log(` ${chalk.cyan('🆔 Session')}   : ${sessionId}`);
      console.log(` ${chalk.cyan('🌍 IP')}        : ${ip}`);
      console.log(` ${chalk.cyan('💻 Device')}    : ${clientInfo.browser} • ${clientInfo.os}${clientInfo.device !== 'desktop' ? ` (${clientInfo.device})` : ''}`);
      console.log(` ${chalk.cyan('📦 Status')}    : ${status} ${statusText}`);
      if (body) {
        console.log(` ${chalk.cyan('📝 Request Body')}`);
        console.log(chalk.gray(JSON.stringify(body, null, 2)));
      }
      if (responseBody) {
        const bodyStr = typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody);
        if (bodyStr.length > 200) {
          console.log(` ${chalk.cyan('📄 Response')}   : ${bodyStr.slice(0, 200)}... (truncated)`);
        } else {
          console.log(` ${chalk.cyan('📄 Response')}   : ${bodyStr}`);
        }
      }
      if (res.locals && res.locals.error) {
        console.log(chalk.gray(' Stack Trace'));
        console.log(chalk.gray('─'.repeat(70)));
        console.log(chalk.gray(res.locals.error.stack));
      }
      console.log(chalk.gray('═'.repeat(70)));
    }
  });

  next();
}

module.exports = {
  apiLogger,
  requestId,
};