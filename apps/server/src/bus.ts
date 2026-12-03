import { EventEmitter } from 'node:events';
import type { ServerEvent } from '@aihub/shared';

class Bus extends EventEmitter {
  publish(ev: ServerEvent) {
    this.emit('event', ev);
  }
}
export const bus = new Bus();
