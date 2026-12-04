import { DrizzleChannelApiOperationRepository } from "../repositories/operations.js";
import { type ChannelApiDatabase, getChannelApiDb } from "./client.js";

export class ChannelApiRepository extends DrizzleChannelApiOperationRepository {
  constructor(db: ChannelApiDatabase = getChannelApiDb()) {
    super(db);
  }
}
