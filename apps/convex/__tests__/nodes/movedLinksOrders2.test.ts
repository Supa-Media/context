// 100 of the 400 random orders through the queue (`movedLinksOrders.helpers.ts`), in a file of their own so the four run at once.
import { movedWorld } from "./movedLinks.helpers";
import { orders } from "./movedLinksOrders.helpers";

orders(2, movedWorld);
