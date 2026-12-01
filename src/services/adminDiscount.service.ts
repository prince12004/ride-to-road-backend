import { IBooking, IBookingAdminDiscount } from "../models/Booking";

/** Booking total as it would be without the admin discount. */
export function totalBeforeAdminDiscount(booking: IBooking): number {
  return booking.totalAmount + (booking.adminDiscount?.amount ?? 0);
}

/**
 * The part of a total an admin discount can reduce: everything except the
 * refundable security deposit (that is returned in full, never discounted).
 */
export function discountableAmount(booking: Pick<IBooking, "securityDeposit">, amountBeforeDiscount: number): number {
  return Math.max(0, amountBeforeDiscount - (booking.securityDeposit ?? 0));
}

/**
 * Sets booking.totalAmount = amountBeforeDiscount − admin discount.
 * A percentage is taken of the rental charges (deposit excluded) and an
 * amount is capped at them. Pass `discount` to set a new one; omit it to
 * re-apply the booking's existing discount after the total changes
 * (schedule edit, extension, closing charges). Value 0 removes it.
 */
export function applyAdminDiscount(
  booking: IBooking,
  amountBeforeDiscount: number,
  discount?: Pick<IBookingAdminDiscount, "type" | "value">,
): void {
  const activeDiscount = discount ?? booking.adminDiscount;
  if (!activeDiscount || !activeDiscount.value) {
    booking.adminDiscount = undefined;
    booking.totalAmount = Math.max(0, amountBeforeDiscount);
    return;
  }

  const base = discountableAmount(booking, amountBeforeDiscount);
  const amount =
    activeDiscount.type === "PERCENTAGE" ? Math.round((base * activeDiscount.value) / 100) : Math.round(activeDiscount.value);
  const boundedAmount = Math.min(Math.max(0, amount), base);
  booking.adminDiscount = { type: activeDiscount.type, value: activeDiscount.value, amount: boundedAmount };
  booking.totalAmount = Math.max(0, amountBeforeDiscount - boundedAmount);
}
