const { compile, evaluate, outputType, FormulaError } = require('../utils/formulaExpression');

const aliases = {
  'million/cumm': 'million/ul', 'million/mm3': 'million/ul', 'x106/ul': 'million/ul',
  'cells/mm3': 'cells/ul', 'cells/cumm': 'cells/ul',
  'thou/mm3': 'x103/ul', '10^3/ul': 'x103/ul', 'x10^3/ul': 'x103/ul',
  'sec': 's', 'seconds': 's', 'years': 'years',
};
const normalizeUnit = (unit) => {
  const key = String(unit ?? '').normalize('NFKC').toLowerCase().replace(/[\u00b5\u03bc]/g, 'u')
    .replace(/\u00b3/g, '3').replace(/\u00b2/g, '2').replace(/\u00d7/g, 'x').replace(/[\u2044\u2215]/g, '/').replace(/[\s\u200b-\u200f\ufeff]/g, '');
  return Object.hasOwn(aliases, key) ? aliases[key] : key;
};
const convert = (value, source, target, dependency) => {
  const from = normalizeUnit(source);
  const to = normalizeUnit(target);
  if (from === to) return value;
  if (from === 'x103/ul' && to === 'cells/ul') return value * 1000;
  if (from === 'cells/ul' && to === 'x103/ul') return value / 1000;
  if (dependency.conversion === 'creatinine' && from === 'umol/l' && to === 'mg/dl') return value / 88.4;
  if (dependency.conversion === 'urine-mass') {
    const factors = { 'mg/l': 1, 'mg/dl': 10, 'g/l': 1000, 'g/dl': 10000 };
    if (Object.hasOwn(factors, from) && Object.hasOwn(factors, to)) return value * factors[from] / factors[to];
  }
  throw new FormulaError('INVALID_UNIT', 'Incompatible unit for ' + dependency.variable +
    ': actual ' + (source || '(missing)') + ', expected ' + (target || '(unitless)') + '.');
};

const validateDefinition = (definition) => {
  const variables = definition.dependencies.map(({ variable }) => variable);
  if (new Set(variables).size !== variables.length) throw new FormulaError('INVALID_INPUT', 'Duplicate dependency variable.');
  const expression = compile(definition.expression, variables);
  const rules = (definition.rules || []).map((rule) => ({ ...rule, tree: compile(rule.when, variables) }));
  if (outputType(expression) !== (definition.outputType === 'category' ? 'string' : 'number')) {
    throw new FormulaError('INVALID_INPUT', 'Expression does not return the declared output type.');
  }
  if (rules.some(({ tree }) => outputType(tree) !== 'boolean')) {
    throw new FormulaError('INVALID_INPUT', 'Validation rules must return a comparison.');
  }
  return { expression, rules };
};

const calculate = (definition, inputs) => {
  try {
    const { expression, rules } = validateDefinition(definition);
    const values = Object.create(null);
    for (const dependency of definition.dependencies) {
      const { variable, requiredUnit, min, max, exclusiveMin } = dependency;
      const input = Object.hasOwn(inputs, variable) ? inputs[variable] : null;
      const raw = typeof input === 'object' && input !== null ? input.value : input;
      if (raw == null || (typeof raw === 'string' && !raw.trim())) {
        throw new FormulaError('PENDING_INPUTS', 'Missing ' + variable + '.');
      }
      if (typeof raw !== 'number' && (typeof raw !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim()))) {
        throw new FormulaError('INVALID_INPUT', 'Invalid number for ' + variable + '.');
      }
      const unit = typeof input === 'object' ? input.unit : requiredUnit;
      let value;
      try {
        value = convert(Number(raw), unit, requiredUnit, dependency);
      } catch (error) {
        if (error.status !== 'INVALID_UNIT' || !input.parameterId) throw error;
        throw new FormulaError('INVALID_UNIT', error.message + ' Parameter: ' + input.label + ' (' + input.parameterId + ').');
      }
      if (!Number.isFinite(value) || (min != null && (exclusiveMin ? value <= min : value < min)) ||
          (max != null && value > max)) {
        throw new FormulaError('INVALID_INPUT', 'Value outside approved limits for ' + variable + '.');
      }
      values[variable] = value;
    }
    for (const rule of rules) {
      const matches = evaluate(rule.tree, values);
      if (typeof matches !== 'boolean') throw new FormulaError('INVALID_INPUT', 'Validation rule must be a comparison.');
      if (matches) throw new FormulaError(rule.status, rule.message);
    }
    const raw = evaluate(expression, values);
    if (definition.outputType === 'category' ? typeof raw !== 'string' : !Number.isFinite(raw)) {
      throw new FormulaError('INVALID_INPUT', 'Unexpected output type.');
    }
    const value = typeof raw === 'number' ? raw.toFixed(definition.decimalPlaces) : raw;
    return { status: 'CALCULATED', raw, value, unit: definition.outputUnit };
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    return { status: error.status, message: error.message, value: '' };
  }
};

module.exports = { calculate, validateDefinition, normalizeUnit, convert };
