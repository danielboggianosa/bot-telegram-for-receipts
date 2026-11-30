const { PayPeriod } = require('../models');
const { periodViews } = require('../domain/period');

// Periodos de sueldo con su final calculado, del más antiguo al más reciente.
const loadViews = async (now) => periodViews(await PayPeriod.find().sort({ start: 1 }).lean(), now);

module.exports = { loadViews };
