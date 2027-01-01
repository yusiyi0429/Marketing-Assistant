// 谈完这一位，接着联系谁：在名单上开始的接着名单往下排，在首页开始的先看约好的，再看钱快到期的。
import type { CallList, Candidate, DueAppointment, DueSoon, Home } from '../../src/api.ts';
import type { Entry } from './call.ts';
import { following } from './places.ts';

export type Upcoming = { from: 'appointment'; who: DueAppointment } | { from: 'soon'; who: DueSoon } | { from: 'list'; who: Candidate; list: Pick<CallList, 'campaign' | 'label' | 'order'>; /** 在名单上排第几位。 */ rank: number };

/** 从这一位往下排的，到底了再从头接上。 */
export function aheadOf(page: Home | CallList, customerId: string): Upcoming[] {
  const all: Upcoming[] = 'customers' in page ? page.customers.map((who, i) => ({ from: 'list', who, list: page, rank: i + 1 }))
    : [...page.appointments.map((who) => ({ from: 'appointment' as const, who })), ...page.due_soon.customers.map((who) => ({ from: 'soon' as const, who }))];
  return following(all.map(({ who }) => who.customer_id), customerId).map((id) => all.find(({ who }) => who.customer_id === id)!);
}

export const entryOf = (next: Upcoming): Entry =>
  (next.from === 'appointment' ? { from: 'appointment', due: next.who } : { from: 'list', campaign: next.from === 'soon' ? next.who.campaign : next.list.campaign });
