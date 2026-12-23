'use strict';
/** The page where anybody can follow a letter by its number: DHL and Deutsche Post share one search. */
const PAGE = 'https://www.dhl.de/de/privatkunden/pakete-empfangen/verfolgen.html?piececode=';
const trackingUrl = (number) => (number ? PAGE + encodeURIComponent(number) : '');

module.exports = { trackingUrl };
