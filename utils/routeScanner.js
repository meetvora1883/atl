const fs = require('fs');
const nodePath = require('path');
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;

let cachedRoutes = null;
let cacheTimestamp = 0;
const CACHE_TTL = 60000;

function joinRoute(prefix, route) {
  if (!prefix || prefix === '/') return route;
  return `${prefix.replace(/\/$/, '')}/${route.replace(/^\//, '')}`;
}

function parseServerMounts() {
  const serverPath = nodePath.join(__dirname, '..', 'server.js');
  if (!fs.existsSync(serverPath)) return {};
  const code = fs.readFileSync(serverPath, 'utf8');
  const ast = parse(code, { sourceType: 'module', plugins: ['objectRestSpread'] });
  const requireMap = {};
  traverse(ast, {
    VariableDeclarator(p) {
      const init = p.node.init;
      if (init && init.type === 'CallExpression' && init.callee.name === 'require') {
        const arg = init.arguments[0];
        if (arg && arg.type === 'StringLiteral') {
          requireMap[p.node.id.name] = arg.value;
        }
      }
    }
  });
  const mounts = {};
  traverse(ast, {
    CallExpression(p) {
      const callee = p.node.callee;
      if (callee.type === 'MemberExpression' &&
          callee.object.name === 'app' &&
          callee.property.name === 'use') {
        const args = p.node.arguments;
        if (args.length >= 2) {
          const firstArg = args[0];
          const secondArg = args[1];
          let prefix = '';
          let routerVar = '';
          if (firstArg.type === 'StringLiteral') prefix = firstArg.value;
          if (secondArg.type === 'Identifier') routerVar = secondArg.name;
          if (prefix && routerVar && requireMap[routerVar]) {
            const reqPath = requireMap[routerVar];
            const fileName = nodePath.basename(reqPath);
            const key = fileName.endsWith('.js') ? fileName : fileName + '.js';
            mounts[key] = prefix;
          }
        }
      }
    }
  });
  return mounts;
}

/**
 * Extract path, query, and body parameters from a route handler.
 * Now accepts a `scope` parameter to avoid Babel traversal errors.
 */
function extractParamsFromHandler(handlerNode, scope) {
  const params = { path: [], query: [], body: [] };
  if (!handlerNode || (handlerNode.type !== 'FunctionExpression' && handlerNode.type !== 'ArrowFunctionExpression')) {
    return params;
  }

  try {
    // Use the provided scope, or fallback to the handler's own scope if available
    const handlerScope = scope || handlerNode.scope;
    traverse(handlerNode, {
      VariableDeclarator(p) {
        const id = p.node.id;
        const init = p.node.init;
        if (init && init.type === 'MemberExpression' &&
            init.object.type === 'Identifier' && init.object.name === 'req') {
          const prop = init.property.name;
          if (prop === 'params' || prop === 'query' || prop === 'body') {
            if (id.type === 'ObjectPattern') {
              id.properties.forEach(propNode => {
                if (propNode.type === 'ObjectProperty' && propNode.key.type === 'Identifier') {
                  const name = propNode.key.name;
                  if (prop === 'params') params.path.push(name);
                  else if (prop === 'query') params.query.push(name);
                  else if (prop === 'body') params.body.push(name);
                }
              });
            }
          }
        }
      },
      MemberExpression(p) {
        const node = p.node;
        if (node.object.type === 'MemberExpression' &&
            node.object.object.type === 'Identifier' && node.object.object.name === 'req' &&
            (node.object.property.name === 'params' || node.object.property.name === 'query' || node.object.property.name === 'body')) {
          const prop = node.object.property.name;
          const name = node.property.name;
          if (name && typeof name === 'string') {
            if (prop === 'params') params.path.push(name);
            else if (prop === 'query') params.query.push(name);
            else if (prop === 'body') params.body.push(name);
          }
        }
      }
    }, handlerScope);
  } catch (err) {
    // If traversal fails, just return empty params (better than crashing)
    console.warn('[RouteScanner] Failed to extract params from handler:', err.message);
  }

  // Deduplicate
  params.path = [...new Set(params.path)];
  params.query = [...new Set(params.query)];
  params.body = [...new Set(params.body)];
  return params;
}

function extractRoutesFromFile(filePath, relativePath, mounts) {
  const code = fs.readFileSync(filePath, 'utf8');
  let ast;
  try {
    ast = parse(code, { sourceType: 'module', plugins: ['objectRestSpread'] });
  } catch (err) {
    console.warn('[RouteScanner] Parse error in', relativePath, err.message);
    return { routes: [], error: err.message };
  }

  const routes = [];
  const fileName = nodePath.basename(filePath);
  const folder = nodePath.dirname(relativePath).replace(/\\/g, '/');

  // Find all router declarations
  const routerVars = [];
  traverse(ast, {
    VariableDeclarator(p) {
      const init = p.node.init;
      if (init && init.type === 'CallExpression') {
        const callee = init.callee;
        if (callee.type === 'MemberExpression' &&
            callee.object.name === 'express' &&
            callee.property.name === 'Router') {
          routerVars.push(p.node.id.name);
        }
      }
    }
  });
  if (routerVars.length === 0) routerVars.push('router');

  // Router-level middleware
  const routerLevelMiddlewares = {};
  routerVars.forEach(rVar => {
    traverse(ast, {
      CallExpression(p) {
        const callee = p.node.callee;
        if (callee.type === 'MemberExpression' &&
            callee.object.type === 'Identifier' &&
            callee.object.name === rVar &&
            callee.property.name === 'use') {
          const args = p.node.arguments;
          const middlewares = [];
          for (let i = 0; i < args.length; i++) {
            const arg = args[i];
            if (arg.type === 'Identifier') middlewares.push(arg.name);
            else if (arg.type === 'CallExpression' && arg.callee.name === 'requirePermission') {
              if (arg.arguments.length > 0 && arg.arguments[0].type === 'StringLiteral') {
                middlewares.push(`requirePermission('${arg.arguments[0].value}')`);
              }
            } else {
              middlewares.push(arg.name || 'anonymous');
            }
          }
          routerLevelMiddlewares[rVar] = middlewares;
        }
      }
    });
  });

  const authMiddlewareNames = ['requireAuth', 'attachUser', 'authenticate', 'ensureLoggedIn'];

  routerVars.forEach(rVar => {
    const baseMiddlewares = routerLevelMiddlewares[rVar] || [];

    // Chained routes: router.route('/path').get(...).put(...)
    traverse(ast, {
      CallExpression(p) {
        const callee = p.node.callee;
        if (callee.type === 'MemberExpression' &&
            callee.object.type === 'Identifier' &&
            callee.object.name === rVar &&
            callee.property.name === 'route') {
          const args = p.node.arguments;
          if (args.length > 0 && args[0].type === 'StringLiteral') {
            const basePath = args[0].value;
            let current = p.parentPath;
            while (current && current.type === 'MemberExpression') {
              if (current.node.property.type === 'Identifier') {
                const method = current.node.property.name;
                if (['get', 'post', 'put', 'delete', 'patch', 'options'].includes(method)) {
                  const call = current.parentPath;
                  if (call && call.type === 'CallExpression') {
                    const callArgs = call.node.arguments;
                    const middlewares = [...baseMiddlewares];
                    let permission = null;
                    let description = '';
                    for (let i = 0; i < callArgs.length - 1; i++) {
                      const arg = callArgs[i];
                      if (arg.type === 'Identifier') middlewares.push(arg.name);
                      else if (arg.type === 'CallExpression' && arg.callee.name === 'requirePermission') {
                        if (arg.arguments.length > 0 && arg.arguments[0].type === 'StringLiteral') {
                          const perm = arg.arguments[0].value;
                          permission = perm;
                          middlewares.push(`requirePermission('${perm}')`);
                        }
                      } else {
                        middlewares.push(arg.name || 'anonymous');
                      }
                    }
                    const handler = callArgs[callArgs.length - 1];
                    // Pass the scope from the current path to avoid Babel errors
                    const handlerScope = call.scope || p.scope;
                    const paramInfo = extractParamsFromHandler(handler, handlerScope);
                    const hasAuth = middlewares.some(m => authMiddlewareNames.some(auth => m.includes(auth)));
                    const leadingComments = p.node.leadingComments;
                    if (leadingComments && leadingComments.length > 0) {
                      const comment = leadingComments[leadingComments.length - 1];
                      description = comment.value.trim().replace(/\n/g, ' ').replace(/\*/g, '');
                    }
                    const mounted = mounts[fileName] || '';
                    const fullPath = joinRoute(mounted, basePath);
                    routes.push({
                      method: method.toUpperCase(),
                      path: basePath,
                      file: fileName,
                      folder: folder,
                      mounted: mounted,
                      fullPath: fullPath,
                      middleware: middlewares,
                      permission: permission,
                      authRequired: hasAuth,
                      description: description,
                      params: paramInfo.path,
                      query: paramInfo.query,
                      body: paramInfo.body,
                    });
                  }
                }
              }
              current = current.parentPath;
            }
          }
        }
      }
    });

    // Regular router.METHOD() calls
    traverse(ast, {
      CallExpression(p) {
        const callee = p.node.callee;
        if (callee.type === 'MemberExpression' &&
            callee.object.type === 'Identifier' &&
            callee.object.name === rVar) {
          const method = callee.property.name;
          if (['get', 'post', 'put', 'delete', 'patch', 'options'].includes(method)) {
            const args = p.node.arguments;
            if (args.length >= 2 && args[0].type === 'StringLiteral') {
              const routePath = args[0].value;
              const middlewares = [...baseMiddlewares];
              let permission = null;
              let description = '';
              for (let i = 1; i < args.length - 1; i++) {
                const arg = args[i];
                if (arg.type === 'Identifier') middlewares.push(arg.name);
                else if (arg.type === 'CallExpression' && arg.callee.name === 'requirePermission') {
                  if (arg.arguments.length > 0 && arg.arguments[0].type === 'StringLiteral') {
                    const perm = arg.arguments[0].value;
                    permission = perm;
                    middlewares.push(`requirePermission('${perm}')`);
                  }
                } else {
                  middlewares.push(arg.name || 'anonymous');
                }
              }
              const handler = args[args.length - 1];
              // Pass the scope from the current path to avoid Babel errors
              const handlerScope = p.scope;
              const paramInfo = extractParamsFromHandler(handler, handlerScope);
              const hasAuth = middlewares.some(m => authMiddlewareNames.some(auth => m.includes(auth)));
              const leadingComments = p.node.leadingComments;
              if (leadingComments && leadingComments.length > 0) {
                const comment = leadingComments[leadingComments.length - 1];
                description = comment.value.trim().replace(/\n/g, ' ').replace(/\*/g, '');
              }
              const mounted = mounts[fileName] || '';
              const fullPath = joinRoute(mounted, routePath);
              routes.push({
                method: method.toUpperCase(),
                path: routePath,
                file: fileName,
                folder: folder,
                mounted: mounted,
                fullPath: fullPath,
                middleware: middlewares,
                permission: permission,
                authRequired: hasAuth,
                description: description,
                params: paramInfo.path,
                query: paramInfo.query,
                body: paramInfo.body,
              });
            }
          }
        }
      }
    });
  });

  return { routes, error: null };
}

function scanRoutes() {
  const routesDir = nodePath.join(__dirname, '..', 'routes');
  if (!fs.existsSync(routesDir)) {
    console.error('[RouteScanner] Routes directory does not exist:', routesDir);
    return { routes: [], errors: [{ file: 'root', error: 'Routes directory not found' }] };
  }
  const allRoutes = [];
  const errors = [];
  const mounts = parseServerMounts();

  function walkDir(dir, baseDir = '') {
    const files = fs.readdirSync(dir);
    for (const file of files) {
      const fullPath = nodePath.join(dir, file);
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        walkDir(fullPath, nodePath.join(baseDir, file));
      } else if (file.endsWith('.js')) {
        const relativePath = nodePath.join(baseDir, file);
        try {
          const result = extractRoutesFromFile(fullPath, relativePath, mounts);
          if (result.error) {
            errors.push({ file: relativePath, error: result.error });
          } else {
            allRoutes.push(...result.routes);
          }
        } catch (err) {
          console.error('[RouteScanner] Error scanning', relativePath, err);
          errors.push({ file: relativePath, error: err.message });
        }
      }
    }
  }

  walkDir(routesDir);

  const unique = new Map();
  for (const route of allRoutes) {
    const key = route.fullPath + '|' + route.method;
    if (!unique.has(key)) {
      unique.set(key, route);
    }
  }
  const result = Array.from(unique.values());
  result.sort((a, b) => a.folder.localeCompare(b.folder) || a.fullPath.localeCompare(b.fullPath));
  console.log('[RouteScanner] Found', result.length, 'routes.');
  return { routes: result, errors };
}

function getRoutes(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedRoutes && (now - cacheTimestamp) < CACHE_TTL) {
    return cachedRoutes;
  }
  cachedRoutes = scanRoutes();
  cacheTimestamp = now;
  return cachedRoutes;
}

module.exports = { scanRoutes, getRoutes };