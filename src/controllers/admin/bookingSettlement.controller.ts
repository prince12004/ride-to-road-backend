/**
 * Post-booking adjustments made by the admin: km correction,
 * damage and challan recoveries, and the security deposit refund. Every change
 * is written to the booking history and the activity log.
 */
import { Request, Response } from "express";
import { Types, isValidObjectId } from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler";
import { ApiError } from "../../utils/ApiError";
import { Booking, IBooking } from "../../models/Booking";
import { BookingStatusHistory } from "../../models/BookingStatusHistory";
import { BookingStatus } from "../../types/enums";
import { logActivity } from "../../services/activityLog.service";
import { combineDateAndTime } from "../../services/availability.service";
import { amountReceived, balanceDue, syncPaymentStatus } from "../../services/payment.service";
import { applyAdminDiscount, totalBeforeAdminDiscount } from "../../services/adminDiscount.service";
import { bookingSummary } from "../../services/bookingSummary.service";
import { extraKmCharge } from "../../services/priceCalculator.service";

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${inr(Math.abs(n))}`;
const adminId = (req: Request) => new Types.ObjectId(req.admin!.id);

async function findBooking(id: string) {
  if (!isValidObjectId(id)) throw new ApiError(404, "Booking not found.");
  const booking = await Booking.findById(id);
  if (!booking) throw new ApiError(404, "Booking not found.");
  return booking;
}

function assertNotCancelled(booking: IBooking) {
  if (booking.status === BookingStatus.CANCELLED) throw new ApiError(400, "This booking is cancelled.");
}

/**
 * Adds `delta` rupees to the booking total, keeping any admin discount applied.
 * The received amount is pinned first so older records without it aren't
 * treated as having paid the new total.
 */
function changeTotal(booking: IBooking, delta: number) {
  booking.payment.amountReceived = amountReceived(booking);
  applyAdminDiscount(booking, totalBeforeAdminDiscount(booking) + delta);
}

async function saveWithHistory(req: Request, res: Response, booking: IBooking, action: string, note: string) {
  syncPaymentStatus(booking);
  await booking.save();
  await BookingStatusHistory.create({
    booking: booking._id,
    status: booking.status,
    note: `${note} Balance due ${inr(balanceDue(booking))}.`,
    changedByAdmin: req.admin!.id,
  });
  await logActivity(req, { action, module: "bookings", recordId: String(booking._id), meta: { note } });
  res.json({ success: true, data: booking });
}

// ------------------------------------------------------------------ damages

export const addDamage = asyncHandler(async (req: Request, res: Response) => {
  const booking = await findBooking(req.params.id);
  assertNotCancelled(booking);
  const { partyDescription, amount } = req.body as { partyDescription: string; amount: number };
  booking.damages.push({ partyDescription, amount, addedBy: adminId(req), createdAt: new Date() });
  changeTotal(booking, amount);
  await saveWithHistory(req, res, booking, "booking_damage_added", `Damage added: ${partyDescription} — ${inr(amount)}.`);
});

export const removeDamage = asyncHandler(async (req: Request, res: Response) => {
  const booking = await findBooking(req.params.id);
  const index = booking.damages.findIndex((d) => String(d._id) === req.params.itemId);
  if (index < 0) throw new ApiError(404, "Damage entry not found.");
  const [item] = booking.damages.splice(index, 1);
  changeTotal(booking, -item.amount);
  await saveWithHistory(req, res, booking, "booking_damage_removed", `Damage removed: ${item.partyDescription} — ${inr(item.amount)}.`);
});

// ------------------------------------------------------------------ challans

export const addChallan = asyncHandler(async (req: Request, res: Response) => {
  const booking = await findBooking(req.params.id);
  assertNotCancelled(booking);
  const { challanNumber, challanDate, amount } = req.body as { challanNumber: string; challanDate: string; amount: number };
  const number = challanNumber.toUpperCase();
  const when = combineDateAndTime(challanDate, "12:00");
  if (Number.isNaN(when.getTime()) || when.getTime() > Date.now() + 24 * 3600_000) throw new ApiError(400, "Challan date can't be in the future.");
  const clash = await Booking.findOne({ "challans.challanNumber": number }).select("bookingId").lean();
  if (clash) throw new ApiError(409, `Challan ${number} is already recorded on booking ${clash.bookingId}.`);

  booking.challans.push({ challanNumber: number, challanDate: when, amount, addedBy: adminId(req), createdAt: new Date() });
  changeTotal(booking, amount);
  await saveWithHistory(req, res, booking, "booking_challan_added", `Challan ${number} dated ${challanDate} added — ${inr(amount)}.`);
});

export const removeChallan = asyncHandler(async (req: Request, res: Response) => {
  const booking = await findBooking(req.params.id);
  const index = booking.challans.findIndex((c) => String(c._id) === req.params.itemId);
  if (index < 0) throw new ApiError(404, "Challan not found.");
  const [item] = booking.challans.splice(index, 1);
  changeTotal(booking, -item.amount);
  await saveWithHistory(req, res, booking, "booking_challan_removed", `Challan ${item.challanNumber} removed — ${inr(item.amount)}.`);
});

// ------------------------------------------------------------------ security deposit

/** Records or corrects the deposit held (e.g. on offline bookings, which don't capture it). */
export const setSecurityDeposit = asyncHandler(async (req: Request, res: Response) => {
  const booking = await findBooking(req.params.id);
  assertNotCancelled(booking);
  if (booking.depositRefund) throw new ApiError(400, "The deposit has already been refunded. Remove the refund first.");
  const { amount, alreadyInTotal } = req.body as { amount: number; alreadyInTotal?: boolean };
  const previous = booking.securityDeposit ?? 0;
  const delta = amount - previous;

  if (alreadyInTotal) {
    if (delta > 0 && delta > totalBeforeAdminDiscount(booking) - previous) throw new ApiError(400, "The deposit can't be more than the booking total.");
    booking.securityDeposit = amount;
    changeTotal(booking, 0); // re-applies any discount against the new rental portion
  } else {
    booking.securityDeposit = amount;
    changeTotal(booking, delta);
  }
  await saveWithHistory(
    req,
    res,
    booking,
    "booking_deposit_updated",
    `Security deposit set to ${inr(amount)} (was ${inr(previous)})${alreadyInTotal ? ", already part of the total" : ""}.`,
  );
});

export const setDepositRefund = asyncHandler(async (req: Request, res: Response) => {
  const booking = await findBooking(req.params.id);
  if (booking.status !== BookingStatus.COMPLETED) throw new ApiError(400, "Close the booking before refunding the security deposit.");
  const deposit = booking.securityDeposit ?? 0;
  if (deposit <= 0) throw new ApiError(400, "No security deposit is recorded on this booking.");

  const { amount, mode, reference, refundedAt, note } = req.body as {
    amount: number;
    mode: "CASH" | "ONLINE";
    reference?: string;
    refundedAt?: string;
    note?: string;
  };
  const received = amountReceived(booking);
  if (amount > deposit) throw new ApiError(400, `Refund can't be more than the deposit (${inr(deposit)}).`);
  if (amount > received) throw new ApiError(400, `Only ${inr(received)} has been received on this booking.`);
  const when = refundedAt ? combineDateAndTime(refundedAt, "12:00") : new Date();
  if (Number.isNaN(when.getTime())) throw new ApiError(400, "Invalid refund date.");

  const updating = Boolean(booking.depositRefund);
  booking.payment.amountReceived = received;
  booking.depositRefund = {
    amount,
    mode,
    reference: reference?.trim() || undefined,
    refundedAt: when,
    note: note?.trim() || undefined,
    recordedBy: adminId(req),
  };
  await saveWithHistory(
    req,
    res,
    booking,
    "booking_deposit_refunded",
    `Security deposit refund ${updating ? "updated" : "recorded"}: ${inr(amount)} of ${inr(deposit)} (${mode === "CASH" ? "cash" : "online"}), ${inr(deposit - amount)} retained.`,
  );
});

export const removeDepositRefund = asyncHandler(async (req: Request, res: Response) => {
  const booking = await findBooking(req.params.id);
  if (!booking.depositRefund) throw new ApiError(404, "No deposit refund recorded.");
  const { amount } = booking.depositRefund;
  booking.depositRefund = undefined;
  await saveWithHistory(req, res, booking, "booking_deposit_refund_removed", `Deposit refund of ${inr(amount)} removed.`);
});

// ------------------------------------------------------------------ km adjustment

export const setKmAdjustment = asyncHandler(async (req: Request, res: Response) => {
  const booking = await findBooking(req.params.id);
  assertNotCancelled(booking);
  const { km, reason } = req.body as { km: number; reason?: string };
  const previous = booking.kmAdjustment?.km ?? 0;
  booking.kmAdjustment = km === 0 ? undefined : { km, reason: reason!.trim(), adjustedAt: new Date(), adjustedBy: adminId(req) };

  let effect = " It will apply when the booking is closed.";
  // `closure` is a nested path, so it reads as {} on open bookings — test a field.
  if (booking.closure?.closedAt) {
    // Already closed: re-price the extra km right away.
    const rate = booking.kmPolicy?.extraKmRate ?? (await bookingSummary(booking)).extraKmRate;
    const { extraKm, charge } = extraKmCharge(Math.max(0, booking.closure.kmDriven + km), booking.closure.includedKm, rate);
    const delta = charge - booking.closure.extraKmCharge;
    booking.payment.amountReceived = amountReceived(booking);
    booking.closure.extraKm = extraKm;
    booking.closure.extraKmCharge = charge;
    booking.additionalCharges = Math.max(0, (booking.additionalCharges ?? 0) + delta);
    changeTotal(booking, delta);
    effect = ` Extra km now ${extraKm} = ${inr(charge)} (${signed(delta)}).`;
  }

  const what = km === 0 ? `KM adjustment removed (was ${previous > 0 ? "+" : ""}${previous} km).` : `KM adjusted ${km > 0 ? "+" : ""}${km} km: ${reason!.trim()}.`;
  await saveWithHistory(req, res, booking, "booking_km_adjusted", what + effect);
});
