import Util from '@services/util.js';
import H5PUtil from './services/utils-h5p.js';
import Dictionary from '@services/dictionary.js';
import { sanitizeCards, sanitizePreviousState } from '@services/sanitize.js';
import ConfirmationDialog from '@components/confirmation-dialog/confirmation-dialog.js';
import Screenreader from '@services/screenreader.js';
import Main from '@components/main.js';
import QuestionTypeContract from '@mixins/question-type-contract.js';
import XAPI from '@mixins/xapi.js';
import '@styles/h5p-idea-board.scss';

/** @constant {string} DEFAULT_LANGUAGE_TAG Default language tag used if not specified in metadata. */
const DEFAULT_LANGUAGE_TAG = 'en';

/** @constant {number} FULL_SCREEN_DELAY_MEDIUM_MS Time some browsers need to go to full screen. */
const FULL_SCREEN_DELAY_MEDIUM_MS = 200;

/** @constant {number} FULL_SCREEN_DELAY_LARGE_MS Time some browsers need to go to full screen. */
const FULL_SCREEN_DELAY_LARGE_MS = 300;

/** @constant {object} BASE_SIZE base size to compute values like font size (as in CoursePresentation). */
const BASE_SIZE = { width: 640, height: 400 };

/** @constant {number} BASE_FONT_SIZE_PX base font size in px. */
const BASE_FONT_SIZE_PX = 16;

/** @constant {string[]} TELEMETRY_PROPERTIES Properties that must be present in telemetry. */
const TELEMETRY_PROPERTIES = ['x', 'y', 'width', 'height'];

/** @constant {object} PREVIOUS_STATE_SCHEMA Schema for sanitizing the previous state. */
const PREVIOUS_STATE_SCHEMA = { main: { wasAnswerGiven: 'boolean', elements: sanitizeCards } };

export default class IdeaBoard extends H5P.EventDispatcher {
  /**
   * @class
   * @param {object} params Parameters passed by the editor.
   * @param {number} contentId Content's id.
   * @param {object} [extras] Saved state, metadata, etc.
   */
  constructor(params, contentId, extras = {}) {
    super('idea-board');

    Util.addMixins(IdeaBoard, [QuestionTypeContract, XAPI]);

    const defaults = Util.extend({}, H5PUtil.getSemanticsDefaults());
    this.params = Util.extend(defaults, params);

    this.contentId = contentId;
    this.extras = extras ?? {};
    this.previousState = sanitizePreviousState(extras?.previousState, PREVIOUS_STATE_SCHEMA) ?? {};

    const defaultLanguage = extras?.metadata?.defaultLanguage || DEFAULT_LANGUAGE_TAG;
    this.languageTag = Util.formatLanguageCode(defaultLanguage);

    this.globals = new Map();
    this.globals.set('contentId', this.contentId);
    this.globals.set('mainInstance', this);
    this.globals.set('params', this.params);
    this.globals.set('baseSize', BASE_SIZE);
    this.globals.set('baseFontSizePx', BASE_FONT_SIZE_PX);
    this.globals.set('isFullscreenSupported', this.isRoot() && H5P.fullscreenSupported);
    this.globals.set('Screenreader', Screenreader);
    this.globals.set('defaultLanguage', defaultLanguage);
    this.globals.set('editor', this.extras.IdeaBoardEditor ?? false);
    this.globals.set('resize', () => {
      this.trigger('resize');
    });

    this.dictionary = new Dictionary();
    this.dictionary.fill({ l10n: this.params.l10n, a11y: this.params.a11y });

    // Confirmation Dialog
    this.confirmationDialog = new ConfirmationDialog({
      globals: this.globals,
    });
    this.globals.set('ConfirmationDialog', this.confirmationDialog);

    // Screenreader for polite screen reading
    document.body.append(Screenreader.getDOM());

    this.sanitizeCards();

    this.main = new Main(
      {
        globals: this.globals,
        dictionary: this.dictionary,
        // Setting editor params as previous state if the latter is not set
        previousState: this.previousState.main ?? { elements: this.params.board.cards },
      },
      {
        onFullscreenClicked: () => {
          this.handleFullscreenClicked();
        },
        updateEditorValues: () => {
          this.updateEditorValues();
        },
        onEdited: (data) => {
          this.trigger('edited', data);
        },
        onAdded: (data) => {
          this.trigger('added', data);
        },
      },
    );

    // Resize fullscreen dimensions when rotating screen
    const recomputeDimensions = () => {
      if (H5P.isFullscreen) {
        window.setTimeout(() => { // Needs time to rotate for window.innerHeight
          this.main.setFullscreen(true);
        }, FULL_SCREEN_DELAY_MEDIUM_MS);
      }
    };

    if (screen?.orientation?.addEventListener) {
      screen?.orientation?.addEventListener('change', () => {
        recomputeDimensions();
      });
    }
    else {
      /*
       * `orientationchange` is deprecated, but guess what browser was late to the party Screen Orientation API ...
       * By something with fruit.
       */
      window.addEventListener('orientationchange', () => {
        recomputeDimensions();
      }, false);
    }

    this.on('resize', () => {
      this.main.resize();
    });
  }

  /**
   * Workaround for H5P core mutating prototype to inject its isRoot, but ES6 inheritance here.
   * @returns {boolean} True, if content type is root. Else false.
   */
  isRoot() {
    return !!this.extras.standalone;
  }

  /**
   * Update the board values in the editor.
   */
  updateEditorValues() {
    if (!this.extras.IdeaBoardEditor || !this.main) {
      return;
    }

    this.extras.IdeaBoardEditor.updateValue(this.getEditorValue());
  }

  /**
   * Sanitize cards, removing invalid ones.
   */
  sanitizeCards() {
    this.params.board.cards = (this.params.board.cards ?? []).filter((card) => {
      if (!card.contentType?.library) {
        return false;
      }

      if (TELEMETRY_PROPERTIES.some((prop) => !(prop in card.telemetry))) {
        return false;
      }

      return true;
    });
  }

  /**
   * Attach library to wrapper.
   * @param {H5P.jQuery} $wrapper Content's container.
   */
  attach($wrapper) {
    this.dom = $wrapper.get(0);

    this.dom.classList.add('h5p-idea-board');
    this.dom.appendChild(this.main.getDOM());

    // When in editor, using-mouse not set by H5P Core, so we set it manually
    if (H5PUtil.isEditor()) {
      this.dom.classList.add('using-mouse');
      this.dom.addEventListener('mousedown', () => {
        this.dom.classList.add('using-mouse');
      });
      this.dom.addEventListener('keydown', () => {
        this.dom.classList.remove('using-mouse');
      });
      this.dom.addEventListener('keyup', () => {
        this.dom.classList.remove('using-mouse');
      });
    }

    // Using same mechanism to determine base width as Course Presentation
    const domWidth = parseInt(this.dom.style.width) || 0;
    const domHeight = parseInt(this.dom.style.height) || 0;

    const baseWidth = (domWidth !== 0) ? domWidth : BASE_SIZE.width;
    const baseHeight = (domHeight !== 0) ? domHeight : BASE_SIZE.height;

    this.globals.set('baseSize', { width: baseWidth, height: baseHeight });
  }

  /**
   * Handle fullscreen button clicked.
   */
  handleFullscreenClicked() {
    window.setTimeout(() => {
      this.toggleFullscreen();
    }, FULL_SCREEN_DELAY_LARGE_MS); // Some devices don't register user gesture before call to to requestFullscreen
  }

  /**
   * Toggle fullscreen button.
   * @param {string|boolean} state enter|false for enter, exit|true for exit.
   */
  toggleFullscreen(state) {
    if (!this.dom) {
      return;
    }

    switch (state) {
      case 'enter':
        state = false;
        break;

      case 'exit':
        state = true;
        break;

      default:
        state = typeof state === 'boolean' ? state : !H5P.isFullscreen;
    }

    if (state) {
      this.container = this.container || this.dom.closest('.h5p-container');
      if (this.container) {
        H5P.fullScreen(H5P.jQuery(this.container), this);
      }
    }
    else {
      H5P.exitFullScreen();
    }

    this.main.setFullscreen(state);
  }

  /**
   * Set background image.
   * @param {object} image Image object.
   */
  setBackgroundImage(image) {
    this.main.setBackgroundImage(image);
  }

  /**
   * Set background color.
   * @param {string} color CSS color value.
   */
  setBackgroundColor(color) {
    this.main.setBackgroundColor(color);
  }

  /**
   * Clear the board.
   */
  clearBoard() {
    this.main.clearBoard();
  }

  /**
   * Add text cards to the board.
   * @param {string[]} cardHTMLs Array of HTML strings representing text cards.
   */
  addTextCards(cardHTMLs) {
    this.main.addTextCards(cardHTMLs);
  }

  /**
   * Get current values for the editor.
   * @returns {object} Current editor values.
   */
  getEditorValue() {
    return this.main.getEditorValue();
  }

  /**
   * Toggle board visibility.
   * @param {boolean} state True to hide the board, false to show it.
   */
  toggleBoardVisibility(state) {
    this.main.toggleVisibility(state);
  }

  /**
   * Get the minimum height of the toolbar.
   * @returns {number} Minimum height of the toolbar.
   */
  getToolbarMinHeight() {
    return this.main.getToolbarMinHeight();
  }

  /**
   * Get the aspect ratio of the board.
   * @returns {number} Aspect ratio of the board.
   */
  getBoardAspectRatio() {
    return this.main.getBoardAspectRatio();
  }

  /**
   * Get current state.
   * @returns {object} Current state to be retrieved later.
   * @see contract at {@link https://h5p.org/documentation/developers/contracts#guides-header-7}
   */
  getCurrentStateWhenNoAnswerGiven() {
    return {
      main: this.main.getCurrentState(),
    };
  }
}
