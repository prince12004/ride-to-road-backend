import { IBooking, IBookingAdminDiscount } from "../models/Booking";

export function totalBeforeAdminDiscount(booking: IBooking): number {
  return booking.totalAmount + (booking.adminDiscount?.amount ?? 0);
}

export function applyAdminDiscount(
  booking: IBooking,
  amountBeforeDiscount: number,
  discount?: Pick<IBookingAdminDiscount, "type" | "value">,
): void {
  const activeDiscount = discount ?? booking.adminDiscount;
  if (!activeDiscount || activeDiscount.value === 0) {
    booking.adminDiscount = undefined;
    booking.totalAmount = Math.max(0, amountBeforeDiscount);
    return;
  }

  const amount =
    activeDiscount.type === "PERCENTAGE"
      ? Math.round((amountBeforeDiscount * activeDiscount.value) / 100)
      : Math.round(activeDiscount.value);
  const boundedAmount = Math.min(Math.max(0, amount), Math.max(0, amountBeforeDiscount));
  booking.adminDiscount = { ...activeDiscount, amount: boundedAmount };
  booking.totalAmount = Math.max(0, amountBeforeDiscount - boundedAmount);
}
