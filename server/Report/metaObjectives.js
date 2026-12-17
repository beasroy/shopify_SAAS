/**
 * Objective -> is this a "Sales" campaign, as Ads Manager's Objective filter
 * means it. OUTCOME_SALES is the current (ODAX) value; campaigns created before
 * that migration still carry the two legacy values, and the monthly report
 * reaches back 37 months, so all three must count or older months silently
 * under-report.
 *
 * Kept in its own module so the nightly job and the monthly report share one
 * definition without the nightly job importing the monthly report's whole
 * dependency graph.
 */
export const SALES_CAMPAIGN_OBJECTIVES = new Set([
    'OUTCOME_SALES',
    'CONVERSIONS',
    'PRODUCT_CATALOG_SALES',
]);
