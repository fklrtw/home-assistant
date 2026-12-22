import type {Logger} from 'pino';
import type {HassArea} from '../hass-types.js';
import type {EntityArea} from './entity.js';
import type {Home} from './home.js';

/**
 * Generic representation of a Home Assistant area owned by a {@link Home}.
 *
 * Domain-specific sensors, computed metrics, and controllers are attached via
 * {@link HomeFeature} modules passed to {@link Home.use}.
 */
export class Area implements EntityArea {
  /**
   * Home Assistant area identifier (`hassArea.area_id`).
   */
  readonly id: string;

  /**
   * Human-readable area name (`hassArea.name`).
   */
  readonly name: string;

  /**
   * Primary alias for this area, falling back to {@link name} when no alias is defined.
   */
  readonly alias: string;

  /**
   * Child logger scoped to this area.
   */
  readonly logger: Logger;

  constructor(
    /**
     * Raw Home Assistant area registry record.
     */
    public readonly hassArea: HassArea,

    /**
     * Owning {@link Home} instance.
     */
    public readonly home: Home,

    parentLogger: Logger,
  ) {
    this.id = hassArea.area_id;
    this.name = hassArea.name;
    this.alias = hassArea.aliases.length >= 1 ? hassArea.aliases[0]! : hassArea.name;
    this.logger = parentLogger.child({name: `area: ${this.name}`});
  }
}
