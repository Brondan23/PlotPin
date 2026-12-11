/**
 * plotpin/no-gm-store-read — INV-5 player-boundary rule (pp-00015).
 *
 * Player Mode renders only from `projectPlayerView(doc)`. In player-named modules
 * this rule reports any read of a GM-only store slice, regardless of the object it
 * is read from (fail-closed), plus destructuring of the same names. The ban is
 * deliberately stronger than the literal `store.campaign` wording of INV-5:
 *
 *   - `store.campaign` is the hydrated GM document;
 *   - `store.deletionSession.doc` is a second full document (soft-deleted view);
 *   - `store.undo` already holds deletion inverses that embed Pins and panels.
 *
 * Bypass shapes on store-derived expressions are closed as well:
 *   - static computed keys are constant-folded (`store['campaign']`, `store['cam' +
 *     'paign']`, ``store[`campaign`]``);
 *   - computed access/destructuring with a non-static key on the store (or a
 *     whole-state value derived from it) is reported (`gmDynamicRead` /
 *     `gmDynamicDestructure`) — a dynamic key cannot be proven safe;
 *   - reflective whole-state access (`Reflect.get`, `Object.entries`, ...) and
 *     whole-state acquisition (`getState`/`subscribe`/`setState` member access on
 *     a store object, a store hook called with no selector or an identity
 *     selector, an object rest pattern over the store) is reported
 *     (`gmReflective`).
 *
 * The tracking is deliberately syntactic and scoped to store-derived receivers:
 * ordinary local code such as `route.points[i]`, `Object.values(localMap)` or
 * `this.setState(next)` stays legal. Static banned names above remain
 * object-agnostic because no player-facing type carries those fields.
 *
 * `store.ui` and `store.status` stay legal: they carry selection, lookup, active
 * map and save state, never campaign content. If a player surface needs data from
 * a banned slice, add the field to `PlayerProjection` instead of widening the rule.
 */

const DEFAULT_PROPERTIES = ['campaign', 'deletionSession', 'undo'];

/** Calls that can read a whole state object without a static property access. */
const REFLECTIVE_CALLEES = new Set([
  'Reflect.get',
  'Reflect.getOwnPropertyDescriptor',
  'Reflect.ownKeys',
  'Object.getOwnPropertyDescriptor',
  'Object.getOwnPropertyDescriptors',
  'Object.getOwnPropertyNames',
  'Object.entries',
  'Object.values',
  'Object.keys',
  'Object.assign',
  'Object.fromEntries',
  // Serializes/clones any object handed to it, including a whole store state.
  'JSON.stringify',
  'structuredClone',
]);

/** Store methods that hand out or subscribe to the whole state object. */
const WHOLE_STATE_METHODS = new Set(['getState', 'subscribe', 'setState']);

/** Fold a statically known string expression; `null` when it cannot be proven. */
function staticString(node) {
  if (node === null || node === undefined) return null;
  if (node.type === 'Literal') {
    if (typeof node.value === 'string') return node.value;
    // Numeric indices are statically safe: no GM slice is named "0".
    if (typeof node.value === 'number') return String(node.value);
    return null;
  }
  if (node.type === 'TemplateLiteral') {
    if (node.expressions.length > 0) return null;
    return node.quasis.map((quasi) => quasi.value.cooked).join('');
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = staticString(node.left);
    if (left === null) return null;
    const right = staticString(node.right);
    return right === null ? null : left + right;
  }
  // Transparent wrappers: `('campaign' as keyof State)`, `('x'!)`, `('x')`.
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSTypeAssertion' ||
    node.type === 'TSNonNullExpression' ||
    node.type === 'ChainExpression' ||
    node.type === 'ParenthesizedExpression'
  ) {
    return staticString(node.expression);
  }
  return null;
}

/** Static property name of a MemberExpression or an object-pattern Property. */
function propertyName(node) {
  const key = node.type === 'Property' ? node.key : node.property;
  if (!node.computed) {
    return key.type === 'Identifier' ? key.name : null;
  }
  return staticString(key);
}

/** `Reflect.get` → "Reflect.get"; `null` for dynamic or non-identifier chains. */
function dottedName(node) {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression') {
    const property = node.computed
      ? staticString(node.property)
      : node.property.type === 'Identifier'
        ? node.property.name
        : null;
    if (property === null) return null;
    const object = dottedName(node.object);
    return object === null ? property : `${object}.${property}`;
  }
  return null;
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Forbid GM-only store slices in Player Mode modules (INV-5: render from projectPlayerView).',
    },
    schema: [
      {
        type: 'object',
        properties: {
          properties: {
            type: 'array',
            items: { type: 'string', minLength: 1 },
            uniqueItems: true,
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      gmRead:
        'INV-5: Player Mode renders only from projectPlayerView(doc); reading "{{name}}" exposes GM-only data.',
      gmDestructure:
        'INV-5: Player Mode renders only from projectPlayerView(doc); do not destructure "{{name}}" from the GM store.',
      gmDynamicRead:
        'INV-5: dynamic property access on the GM store in a Player Mode module can expose a banned slice; use projectPlayerView and a literal field instead.',
      gmDynamicDestructure:
        'INV-5: dynamic destructuring from the GM store in a Player Mode module can expose a banned slice; use projectPlayerView and a literal field instead.',
      gmReflective:
        'INV-5: "{{name}}" can expose the whole GM store in Player Mode; render from projectPlayerView(doc) instead.',
    },
  },

  create(context) {
    const configured = context.options[0];
    const banned = new Set(
      configured !== undefined && Array.isArray(configured.properties)
        ? configured.properties
        : DEFAULT_PROPERTIES,
    );

    // Names bound to a whole-store value (`const all = useAppStore.getState()`,
    // selector parameters, object-rest bindings). The tracking is name-based
    // and syntactic: precise enough for the shapes a player module can write,
    // and it leaves unrelated locals (indexed drawing loops, `this.setState`)
    // alone. pp-00028's poisoned-store mount test is the runtime backstop.
    const wholeStateNames = new Set();
    // Names bound to the store/hook object itself (`const alias = useAppStore`).
    const storeObjectNames = new Set();

    function unwrap(node) {
      let current = node;
      while (
        current !== null &&
        current !== undefined &&
        (current.type === 'TSAsExpression' ||
          current.type === 'TSTypeAssertion' ||
          current.type === 'TSNonNullExpression' ||
          current.type === 'ChainExpression' ||
          current.type === 'ParenthesizedExpression')
      ) {
        current = current.expression;
      }
      return current ?? null;
    }

    function rootName(node) {
      const current = unwrap(node);
      if (current === null) return null;
      if (current.type === 'Identifier') return current.name;
      if (current.type === 'MemberExpression') return rootName(current.object);
      if (current.type === 'CallExpression') return rootName(current.callee);
      return null;
    }

    function isStoreHookName(name) {
      return name !== null && (name === 'store' || /Store$/.test(name));
    }

    function isStoreHookCallee(callee) {
      const current = unwrap(callee);
      return current !== null && current.type === 'Identifier' && isStoreHookName(current.name);
    }

    function identitySelector(fn) {
      const current = unwrap(fn);
      if (
        current === null ||
        (current.type !== 'ArrowFunctionExpression' && current.type !== 'FunctionExpression')
      ) {
        return false;
      }
      const param = current.params[0];
      if (param === undefined || param.type !== 'Identifier') return false;
      const body = unwrap(current.body);
      if (body !== null && body.type === 'Identifier') return body.name === param.name;
      if (body !== null && body.type === 'BlockExpression') {
        const returns = body.body.filter((statement) => statement.type === 'ReturnStatement');
        const argument = returns.length === 1 ? unwrap(returns[0].argument) : null;
        return argument !== null && argument.type === 'Identifier' && argument.name === param.name;
      }
      return false;
    }

    /** True when `node` itself is (or directly yields) the whole store state. */
    function isWholeStoreExpression(node) {
      const current = unwrap(node);
      if (current === null) return false;
      if (current.type === 'Identifier') {
        return wholeStateNames.has(current.name) || current.name === 'state' || current.name === 'store';
      }
      if (current.type === 'MemberExpression') {
        // `all[key]` stays whole-state; `all.ui` is a safe slice, not the store.
        return (
          isWholeStoreExpression(current.object) &&
          current.computed &&
          staticString(current.property) === null
        );
      }
      if (current.type === 'CallExpression') {
        const callee = unwrap(current.callee);
        if (
          callee !== null &&
          callee.type === 'MemberExpression' &&
          propertyName(callee) === 'getState' &&
          isStoreObjectExpression(callee.object)
        ) {
          return true;
        }
        if (isStoreHookCallee(callee)) {
          return current.arguments.length === 0 || identitySelector(current.arguments[0]);
        }
      }
      return false;
    }

    /** True when `node` denotes the store/hook object (not a safe slice of it). */
    function isStoreObjectExpression(node) {
      const current = unwrap(node);
      if (current === null) return false;
      if (current.type === 'Identifier') {
        return (
          wholeStateNames.has(current.name) ||
          storeObjectNames.has(current.name) ||
          current.name === 'state' ||
          current.name === 'store' ||
          isStoreHookName(current.name)
        );
      }
      if (current.type === 'MemberExpression') {
        if (current.object.type === 'ThisExpression') return false;
        const name = propertyName(current);
        if (name === 'ui' || name === 'status') return false;
        return isStoreObjectExpression(current.object);
      }
      if (current.type === 'CallExpression') return isWholeStoreExpression(current);
      return false;
    }

    function collectTainted(node) {
      if (node === null || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const entry of node) collectTainted(entry);
        return;
      }
      if (typeof node.type === 'string') {
        if (node.type === 'VariableDeclarator' && node.init !== null && isWholeStoreExpression(node.init)) {
          if (node.id.type === 'Identifier') wholeStateNames.add(node.id.name);
          if (node.id.type === 'ObjectPattern') {
            for (const property of node.id.properties) {
              if (property.type === 'RestElement' && property.argument.type === 'Identifier') {
                wholeStateNames.add(property.argument.name);
              }
            }
          }
        }
        if (
          node.type === 'VariableDeclarator' &&
          node.id.type === 'Identifier' &&
          node.init !== null &&
          node.init.type === 'ObjectExpression' &&
          node.init.properties.some(
            (property) => property.type === 'SpreadElement' && isWholeStoreExpression(property.argument),
          )
        ) {
          wholeStateNames.add(node.id.name);
        }
        if (
          node.type === 'VariableDeclarator' &&
          node.id.type === 'Identifier' &&
          node.init !== null &&
          isStoreObjectExpression(node.init)
        ) {
          storeObjectNames.add(node.id.name);
        }
        if (
          node.type === 'AssignmentExpression' &&
          node.left.type === 'Identifier' &&
          isWholeStoreExpression(node.right)
        ) {
          wholeStateNames.add(node.left.name);
        }
        if (
          node.type === 'AssignmentExpression' &&
          node.left.type === 'Identifier' &&
          isStoreObjectExpression(node.right)
        ) {
          storeObjectNames.add(node.left.name);
        }
        if (node.type === 'CallExpression') {
          const callee = unwrap(node.callee);
          const method = callee !== null && callee.type === 'MemberExpression' ? propertyName(callee) : null;
          const observesState =
            isStoreHookCallee(callee) ||
            (method === 'subscribe' && callee !== null && isStoreObjectExpression(callee.object));
          if (observesState) {
            const selector = unwrap(node.arguments[0]);
            const param =
              selector !== null &&
              (selector.type === 'ArrowFunctionExpression' || selector.type === 'FunctionExpression')
                ? selector.params[0]
                : null;
            if (param !== null && param !== undefined && param.type === 'Identifier') {
              wholeStateNames.add(param.name);
            }
          }
        }
      }
      for (const [key, value] of Object.entries(node)) {
        if (key !== 'parent') collectTainted(value);
      }
    }

    function refreshTaint(program) {
      let before = -1;
      while (before !== wholeStateNames.size) {
        before = wholeStateNames.size;
        collectTainted(program);
      }
    }

    /** Source expression an ObjectPattern destructures from, or `null`. */
    function patternSource(node) {
      let current = node;
      while (current.parent !== undefined && current.parent !== null) {
        const parent = current.parent;
        if (parent.type === 'VariableDeclarator' && parent.id === current) return parent.init;
        if (parent.type === 'AssignmentExpression' && parent.left === current) return parent.right;
        if (parent.type === 'Property' && parent.value === current) {
          current = parent.parent;
          continue;
        }
        if (parent.type === 'ArrayPattern' || parent.type === 'ObjectPattern' || parent.type === 'RestElement') {
          current = parent;
          continue;
        }
        return null;
      }
      return null;
    }

    return {
      Program(node) {
        refreshTaint(node);
      },
      MemberExpression(node) {
        const name = propertyName(node);
        if (name !== null) {
          if (banned.has(name)) context.report({ node, messageId: 'gmRead', data: { name } });
          else if (WHOLE_STATE_METHODS.has(name) && isStoreObjectExpression(node.object)) {
            context.report({ node, messageId: 'gmReflective', data: { name } });
          }
          return;
        }
        if (node.computed && isWholeStoreExpression(node.object)) {
          context.report({ node, messageId: 'gmDynamicRead' });
        }
      },
      ObjectPattern(node) {
        const source = patternSource(node);
        const sourceIsWhole = source !== null && isWholeStoreExpression(source);
        const sourceIsStoreObject = source !== null && isStoreObjectExpression(source);
        for (const property of node.properties) {
          if (property.type === 'RestElement') {
            if (sourceIsWhole) {
              context.report({
                node: property,
                messageId: 'gmReflective',
                data: {
                  name:
                    property.argument.type === 'Identifier'
                      ? `...${property.argument.name}`
                      : '...rest',
                },
              });
            }
            continue;
          }
          const name = propertyName(property);
          if (name !== null) {
            if (banned.has(name)) {
              context.report({
                node: property,
                messageId: 'gmDestructure',
                data: { name },
              });
            } else if (WHOLE_STATE_METHODS.has(name) && sourceIsStoreObject) {
              context.report({ node: property, messageId: 'gmReflective', data: { name } });
            }
            continue;
          }
          if (property.computed && sourceIsWhole) {
            context.report({ node: property, messageId: 'gmDynamicDestructure' });
          }
        }
      },
      SpreadElement(node) {
        if (isWholeStoreExpression(node.argument)) {
          context.report({ node, messageId: 'gmReflective', data: { name: '...spread' } });
        }
      },
      CallExpression(node) {
        const callee = unwrap(node.callee);
        const dotted = dottedName(callee);
        if (
          dotted !== null &&
          REFLECTIVE_CALLEES.has(dotted) &&
          node.arguments.some((argument) => isWholeStoreExpression(argument))
        ) {
          context.report({ node, messageId: 'gmReflective', data: { name: dotted } });
        }
        if (
          isStoreHookCallee(callee) &&
          (node.arguments.length === 0 || identitySelector(node.arguments[0]))
        ) {
          context.report({
            node,
            messageId: 'gmReflective',
            data: { name: dotted ?? rootName(callee) ?? 'store hook' },
          });
        }
      },
    };
  },
};

export default rule;
