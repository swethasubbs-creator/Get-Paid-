/*
 * Invoice & Quote Builder — common tax presets by country or region.
 * Rates are the commonly published standard rates as of 2025. They change,
 * and many businesses charge a different or reduced rate, so the app always
 * lets people edit them and tells them to check with their tax office.
 * Part of Small Business Kit. MIT License.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.InvoicePresets = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Each preset: label shown on the button, and the taxes it sets up.
  const t = (name, rate, compound) => ({ name, rate, compound: !!compound });
  const PRESETS = {
    CA: [
      { label: 'GST 5%', taxes: [t('GST', '5')] },
      { label: 'HST 13% (Ontario)', taxes: [t('HST', '13')] },
      { label: 'HST 14% (Nova Scotia)', taxes: [t('HST', '14')] },
      { label: 'HST 15% (NB, NL, PEI)', taxes: [t('HST', '15')] },
      { label: 'GST 5% + PST 7% (BC)', taxes: [t('GST', '5'), t('PST', '7')] },
      { label: 'GST 5% + QST 9.975% (Quebec)', taxes: [t('GST', '5'), t('QST', '9.975')] },
      { label: 'GST 5% + PST 6% (Saskatchewan)', taxes: [t('GST', '5'), t('PST', '6')] },
      { label: 'GST 5% + RST 7% (Manitoba)', taxes: [t('GST', '5'), t('RST', '7')] },
    ],
    US: [
      { label: 'Sales tax (enter your rate)', taxes: [t('Sales tax', '')] },
    ],
    GB: [
      { label: 'VAT 20%', taxes: [t('VAT', '20')] },
      { label: 'VAT 5% (reduced)', taxes: [t('VAT', '5')] },
    ],
    IE: [{ label: 'VAT 23%', taxes: [t('VAT', '23')] }, { label: 'VAT 13.5%', taxes: [t('VAT', '13.5')] }],
    DE: [{ label: 'MwSt 19%', taxes: [t('MwSt', '19')] }, { label: 'MwSt 7%', taxes: [t('MwSt', '7')] }],
    FR: [{ label: 'TVA 20%', taxes: [t('TVA', '20')] }, { label: 'TVA 10%', taxes: [t('TVA', '10')] }],
    NL: [{ label: 'BTW 21%', taxes: [t('BTW', '21')] }, { label: 'BTW 9%', taxes: [t('BTW', '9')] }],
    ES: [{ label: 'IVA 21%', taxes: [t('IVA', '21')] }, { label: 'IVA 10%', taxes: [t('IVA', '10')] }],
    IT: [{ label: 'IVA 22%', taxes: [t('IVA', '22')] }, { label: 'IVA 10%', taxes: [t('IVA', '10')] }],
    AU: [{ label: 'GST 10%', taxes: [t('GST', '10')] }],
    NZ: [{ label: 'GST 15%', taxes: [t('GST', '15')] }],
    SG: [{ label: 'GST 9%', taxes: [t('GST', '9')] }],
    ZA: [{ label: 'VAT 15%', taxes: [t('VAT', '15')] }],
    AE: [{ label: 'VAT 5%', taxes: [t('VAT', '5')] }],
    IN: [{ label: 'GST 18%', taxes: [t('GST', '18')] }, { label: 'GST 5%', taxes: [t('GST', '5')] }],
    JP: [{ label: 'Consumption tax 10%', taxes: [t('Consumption tax', '10')] }],
    MX: [{ label: 'IVA 16%', taxes: [t('IVA', '16')] }],
  };

  const NAMES = {
    CA: 'Canada', US: 'United States', GB: 'United Kingdom', IE: 'Ireland', DE: 'Germany', FR: 'France',
    NL: 'Netherlands', ES: 'Spain', IT: 'Italy', AU: 'Australia', NZ: 'New Zealand', SG: 'Singapore',
    ZA: 'South Africa', AE: 'United Arab Emirates', IN: 'India', JP: 'Japan', MX: 'Mexico',
  };

  /** Region code from a locale like "en-CA" ("" if none). */
  function regionOf(locale) {
    const m = /[-_]([A-Za-z]{2})\b/.exec(String(locale || ''));
    return m ? m[1].toUpperCase() : '';
  }

  function forRegion(region) {
    return PRESETS[String(region || '').toUpperCase()] || [];
  }

  /** Fresh tax objects for a preset, with new ids from makeId. */
  function build(preset, makeId) {
    return preset.taxes.map((x) => ({ id: makeId(), name: x.name, rate: x.rate, compound: x.compound }));
  }

  return { PRESETS, NAMES, regionOf, forRegion, build };
});
