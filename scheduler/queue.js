export const lanes = Object.freeze(["input", "proof", "background"]);

export class FrameQueue {
  constructor() {
    this.tickets = new Map();
    this.buckets = new Map(lanes.map(lane => [lane, new Set()]));
    this.serial = 0;
  }

  enqueue(work) {
    if (!this.buckets.has(work.lane)) throw new RangeError("Unknown work priority");
    if (typeof work.step !== "function" || !work.owner || !work.kind) {
      throw new TypeError("A ticket needs an owner, kind and step");
    }
    const ticket = {
      ...work,
      id: ++this.serial,
      rounds: 0,
      cost: 0,
      eligible: 0
    };
    this.tickets.set(ticket.id, ticket);
    this.buckets.get(ticket.lane).add(ticket.id);
    return ticket.id;
  }

  next(frame, available) {
    for (const lane of lanes) {
      const bucket = this.buckets.get(lane);
      for (const id of bucket) {
        const ticket = this.tickets.get(id);
        if (ticket.eligible <= frame && available(ticket)) return ticket;
      }
    }
    return null;
  }

  complete(id) {
    const ticket = this.tickets.get(id);
    if (!ticket) return false;
    this.tickets.delete(id);
    this.buckets.get(ticket.lane).delete(id);
    return true;
  }

  defer(ticket, frame, cost) {
    if (this.tickets.get(ticket.id) !== ticket) return;
    ticket.rounds++;
    ticket.cost += cost;
    ticket.eligible = frame + 1;
    const bucket = this.buckets.get(ticket.lane);
    bucket.delete(ticket.id);
    bucket.add(ticket.id);
  }

  cancelOwner(owner) {
    const removed = [];
    for (const ticket of this.tickets.values()) {
      if (ticket.owner !== owner) continue;
      this.complete(ticket.id);
      removed.push(ticket.id);
    }
    return removed;
  }

  snapshot() {
    return lanes.flatMap(lane => [...this.buckets.get(lane)].map(id => {
      const ticket = this.tickets.get(id);
      return {
        id,
        owner: ticket.label ?? ticket.owner,
        kind: ticket.kind,
        revision: ticket.revision,
        lane,
        rounds: ticket.rounds,
        eligible: ticket.eligible,
        cost: ticket.cost
      };
    }));
  }

  get size() {
    return this.tickets.size;
  }
}
