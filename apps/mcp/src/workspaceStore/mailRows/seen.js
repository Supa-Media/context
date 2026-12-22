/**
 * What each person last saw of each thread (SUPA-292, "Make Agent Mail live"), so read and unread follow the person
 * from one device to the next:
 *
 *   ws.mailrows.seen { thread, at } → { served, ok }
 *
 * Who is asking comes from the judged fields, never from the request. The base holds only the shape.
 */

export function serveMailSeen(_store, _fields, _judge) {
  return { served: false };
}
