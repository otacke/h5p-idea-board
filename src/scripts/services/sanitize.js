import DOMPurify from 'dompurify';
import H5PUtil from '@services/utils-h5p.js';
import Util from '@services/util.js';
import { sanitizeColor } from '@services/utils-color.js';

/** @constant {string[]} DEFAULT_TAGS Tags that H5P core allows in addition to those in semantics, plus CKEditor's i. */
const DEFAULT_TAGS = ['div', 'span', 'p', 'br', 'li', 's', 'i'];

/** @constant {string[]} ALLOWED_ATTRIBUTES Attributes that H5P core's CKEditor sets. */
const ALLOWED_ATTRIBUTES = ['href', 'target', 'rel', 'style'];

/** @constant {RegExp} ALLOWED_URL Matches http(s) and mailto URLs and relative URLs. */
const ALLOWED_URL = /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

/** @constant {RegExp[]} ALLOWED_STYLES Style declarations that H5P core allows for font size, color and alignment. */
const ALLOWED_STYLES = [
  /^font-size: *[0-9.]+(em|px|%)$/i,
  /^color: *(#[a-f0-9]{3}([a-f0-9]{3})?|(rgb|hsl)a?\([0-9,.% ]+\))$/i,
  /^text-align: *(center|left|right)$/i,
];

/** @constant {string[]} CARD_TAGS Tags that Editable Text's text and H5P.Image's caption allow in their semantics. */
const CARD_TAGS = [
  'sub', 'sup', 'strong', 'em', 'p', 'code', 'u', 'del', 'a', 'ul', 'ol', 'hr', 'pre', 'h2', 'h3',
];

/** @constant {RegExp} CARD_LIBRARY Matches content types that can be used for cards. */
const CARD_LIBRARY = /^H5P\.Editable(Text|Medium) \d+\.\d+$/;

/** @constant {RegExp} MEDIUM_LIBRARY Matches content types that Editable Medium can use. */
const MEDIUM_LIBRARY = /^H5P\.(Image|Audio|Video) \d+\.\d+$/;

/** @constant {RegExp} UNSAFE_URL Matches characters that could break out of HTML. H5P core encodes ' as &#039;. */
const UNSAFE_URL = /["<>]|&(quot|lt|gt|#(?!0?39;))/i;

DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (data.attrName !== 'style') {
    return;
  }

  const styles = data.attrValue
    .split(';')
    .map((style) => style.trim())
    .filter((style) => ALLOWED_STYLES.some((pattern) => pattern.test(style)));

  data.attrValue = styles.map((style) => `${style};`).join('');
  data.keepAttr = styles.length > 0;
});

/**
 * Sanitize HTML. Tags that are not allowed are removed, but their text is kept.
 * @param {string} html HTML, not trustworthy.
 * @param {string[]} tags Allowed tags as listed in semantics.
 * @returns {string|undefined} Sanitized HTML, undefined if the input is not a string.
 */
export const sanitizeHTML = (html, tags) => {
  if (typeof html !== 'string') {
    return undefined;
  }

  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [...DEFAULT_TAGS, ...tags],
    ALLOWED_ATTR: ALLOWED_ATTRIBUTES,
    ALLOWED_URI_REGEXP: ALLOWED_URL,
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
  });
};

/**
 * Sanitize previous state. Values that are not described by the schema or do not match it are dropped.
 * @param {object|string|number|boolean|null} state Previous state or part of it, not trustworthy.
 * @param {string|function|object|Array} schema Type name, function returning the sanitized value, or nested schemas.
 * @returns {object|string|number|boolean|null|undefined} Sanitized state, undefined if it does not match the schema.
 * @example sanitizePreviousState(state, { score: 'number', answers: ['string'], color: sanitizeColor })
 */
export const sanitizePreviousState = (state, schema) => {
  if (typeof schema === 'function') {
    return schema(state);
  }

  if (typeof schema === 'string') {
    return typeof state === schema ? state : undefined;
  }

  if (Array.isArray(schema)) {
    // Items that do not match become undefined instead of being removed, because their position may matter
    return Array.isArray(state) ? state.map((item) => sanitizePreviousState(item, schema[0])) : undefined;
  }

  if (typeof state !== 'object' || state === null || Array.isArray(state)) {
    return undefined;
  }

  const sanitizedState = {};
  Object.keys(schema).forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(state, key)) {
      return;
    }

    const value = sanitizePreviousState(state[key], schema[key]);
    if (value !== undefined) {
      sanitizedState[key] = value;
    }
  });

  return sanitizedState;
};

/**
 * Sanitize parameters of a card's content type or its state. Everything but HTML fields and URLs becomes plain text.
 * @param {object|string|number|boolean|null} params Parameters or part of them, not trustworthy.
 * @param {string} [name] Name of the parameter.
 * @returns {object|string|number|boolean|null|undefined} Sanitized parameters.
 */
const sanitizeCardParams = (params, name) => {
  if (typeof params === 'string') {
    if (name === 'text' || name === 'caption') {
      return sanitizeHTML(params, CARD_TAGS);
    }

    if (name === 'path' || name === 'sourceURL') {
      return UNSAFE_URL.test(params) ? undefined : params;
    }

    return Util.toPlainText(params);
  }

  if (Array.isArray(params)) {
    return params.map((item) => sanitizeCardParams(item));
  }

  if (typeof params !== 'object' || params === null) {
    return params;
  }

  const sanitizedParams = {};
  Object.keys(params).forEach((key) => {
    if (key !== '__proto__' && key !== 'constructor') {
      sanitizedParams[key] = sanitizeCardParams(params[key], key);
    }
  });

  return sanitizedParams;
};

/**
 * Sanitize content type of a card.
 * @param {object} contentType Content type of a card, not trustworthy.
 * @returns {object|undefined} Sanitized content type, undefined if it cannot be used for cards.
 */
const sanitizeCardContentType = (contentType) => {
  if (!CARD_LIBRARY.test(contentType?.library)) {
    return undefined;
  }

  const medium = contentType.params?.contentType;
  if (medium && !MEDIUM_LIBRARY.test(medium.library)) {
    return undefined;
  }

  return { ...sanitizeCardParams(contentType), params: sanitizeCardParams(contentType.params ?? {}) };
};

/**
 * Sanitize telemetry value.
 * @param {string|number} value Position or size in percent, not trustworthy.
 * @returns {number|undefined} Position or size, undefined if it is not a number.
 */
const sanitizeTelemetryValue = (value) => {
  const number = parseFloat(value);
  return Number.isFinite(number) ? number : undefined;
};

/** @constant {object} CARD_SCHEMA Schema for sanitizing a card. */
const CARD_SCHEMA = {
  id: 'string',
  contentType: sanitizeCardContentType,
  previousState: sanitizeCardParams,
  cardSettings: {
    cardWasGeneratedByUser: 'boolean',
    cardBackgroundColor: sanitizeColor,
    cardBorderColor: sanitizeColor,
    cardRating: 'number',
  },
  cardCapabilities: {
    canUserEditCard: 'boolean',
    canUserMoveCard: 'boolean',
    canUserResizeCard: 'boolean',
    canUserDeleteCard: 'boolean',
    canUserRateCard: 'boolean',
  },
  telemetry: {
    x: sanitizeTelemetryValue,
    y: sanitizeTelemetryValue,
    width: sanitizeTelemetryValue,
    height: sanitizeTelemetryValue,
  },
};

/**
 * Sanitize cards. Cards without a content type that can be used for cards are removed.
 * @param {object[]} cards Cards from the previous state, not trustworthy.
 * @returns {object[]|undefined} Sanitized cards, undefined if the input is not an array.
 */
export const sanitizeCards = (cards) => {
  return sanitizePreviousState(cards, [CARD_SCHEMA])
    ?.filter((card) => card?.contentType)
    .map((card) => ({
      ...card,
      cardSettings: {
        cardBackgroundColor: H5PUtil.semanticsFieldSelector({ name: 'cardBackgroundColor' }).default,
        cardBorderColor: H5PUtil.semanticsFieldSelector({ name: 'cardBorderColor' }).default,
        ...card.cardSettings,
      },
      cardCapabilities: card.cardCapabilities ?? {},
      telemetry: card.telemetry ?? {},
    }));
};

/**
 * Sanitize pasted card. Copied cards hold their settings on the top level instead of in cardSettings.
 * @param {object} card Card from the clipboard, not trustworthy.
 * @returns {object|undefined} Sanitized card, undefined if its content type cannot be used for cards.
 */
export const sanitizePastedCard = (card) => {
  const sanitizedCard = sanitizePreviousState(card, { ...CARD_SCHEMA, ...CARD_SCHEMA.cardSettings });
  return sanitizedCard?.contentType ? sanitizedCard : undefined;
};
