const { compile, evaluate, outputType, FormulaError } = require('../utils/formulaExpression');

const { normalizeUnit, convert, outputUnitFor, outputPrecisionFor, convertFormulaOutput } = require('../utils/formulaUnits');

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

const calculate = (definition, inputs, { targetUnit, outputDecimalPlaces } = {}) => {
  try {
    const { expression, rules } = validateDefinition(definition);
    const values = Object.create(null);
    let missing;
    for (const dependency of definition.dependencies) {
      const { variable, requiredUnit, min, max, exclusiveMin } = dependency;
      const input = Object.hasOwn(inputs, variable) ? inputs[variable] : null;
      const raw = typeof input === 'object' && input !== null ? input.value : input;
      if (raw == null || (typeof raw === 'string' && !raw.trim())) {
        if (input && typeof input === 'object') convert(1, input.unit, requiredUnit, dependency);
        missing ??= variable;
        continue;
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
    if (missing) {
      convertFormulaOutput(1, definition, targetUnit);
      throw new FormulaError('PENDING_INPUTS', 'Missing ' + missing + '.');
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
    const targetRaw = convertFormulaOutput(raw, definition, targetUnit);
    if (typeof targetRaw === 'number' && !Number.isFinite(targetRaw)) {
      throw new FormulaError('INVALID_INPUT', 'Converted output is not finite.');
    }
    const precision = outputDecimalPlaces ?? outputPrecisionFor(definition, targetUnit);
    const value = typeof targetRaw === 'number' ? targetRaw.toFixed(precision) : targetRaw;
    return { status: 'CALCULATED', raw: targetRaw, value, unit: outputUnitFor(definition, targetUnit) };
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    return { status: error.status, message: error.message, value: '' };
  }
};

module.exports = { calculate, validateDefinition, normalizeUnit, convert, convertFormulaOutput, outputPrecisionFor };
