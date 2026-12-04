const mongoose = require('mongoose');
const env = require('../config/env');

const toObjectId = (id) => {
  if (!id) return null;
  if (id instanceof mongoose.Types.ObjectId) return id;
  return mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(String(id)) : id;
};

/**
 * Resolve catalogue/formula laboratory IDs scoped strictly to the requesting lab.
 * For ADL (6b0ff9a78fcd3b977bb94e4c) only, includes the read-only shared catalogue lab
 * (6afea89e3c0b9ae4477e9de8) containing the 172 tests, 10 testgroups, and 30 formulas,
 * without touching CCPL or modifying any MongoDB documents.
 */
const getCatalogueLabIds = (laboratoryId) => {
  if (!laboratoryId) return [];
  const primary = toObjectId(laboratoryId);
  const ids = [primary];

  if (
    env.ADL_LABORATORY_ID &&
    env.CATALOGUE_LABORATORY_ID &&
    String(laboratoryId) === String(env.ADL_LABORATORY_ID) &&
    String(env.CATALOGUE_LABORATORY_ID) !== String(laboratoryId)
  ) {
    ids.push(toObjectId(env.CATALOGUE_LABORATORY_ID));
  }

  return ids;
};

const buildLabClause = (laboratoryId) => {
  const labIds = getCatalogueLabIds(laboratoryId);
  if (labIds.length === 0) return {};
  return labIds.length === 1
    ? { laboratoryId: labIds[0] }
    : { laboratoryId: { $in: labIds } };
};

const buildCatalogueLabFilter = (laboratoryId, extra = {}, { includeNull = true } = {}) => {
  const filter = { ...extra };
  const labIds = getCatalogueLabIds(laboratoryId);
  if (labIds.length === 0) return filter;

  const labClause = buildLabClause(laboratoryId);

  if (!includeNull) {
    return { ...filter, ...labClause };
  }

  const nullOrLabClause = {
    $or: [
      labClause,
      { laboratoryId: null },
      { laboratoryId: { $exists: false } },
    ],
  };

  if (filter.$or) {
    const existingOr = filter.$or;
    delete filter.$or;
    filter.$and = [...(filter.$and || []), { $or: existingOr }, nullOrLabClause];
    return filter;
  }

  return { ...filter, ...nullOrLabClause };
};

module.exports = {
  toObjectId,
  getCatalogueLabIds,
  buildLabClause,
  buildCatalogueLabFilter,
};
