const { MerchantRule, Category } = require('../models');
const { merchantKey } = require('../domain/insights');

// Lo que el usuario corrige a mano se recuerda por comercio y se usa la próxima vez.

async function learnRule(transaction, changes) {
    if (transaction.type !== 'expense' || transaction.status !== 'confirmed') return;
    const key = merchantKey(transaction.merchant);
    if (key.length < 3) return;
    const update = {};
    if ('categoryId' in changes && transaction.categoryId && !transaction.splits?.length) {
        const category = await Category.findById(transaction.categoryId).lean();
        // «Otros» no enseña nada.
        if (category && category.name !== 'Otros') update.categoryId = transaction.categoryId;
    }
    if ('accountId' in changes && transaction.accountId) update.accountId = transaction.accountId;
    if (Object.keys(update).length) await MerchantRule.updateOne({ key }, { $set: update }, { upsert: true });
}

async function findRule(merchant) {
    const key = merchantKey(merchant);
    return key.length < 3 ? null : MerchantRule.findOne({ key }).lean();
}

module.exports = { learnRule, findRule };
