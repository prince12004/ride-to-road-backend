import { Booking, IBooking } from "../models/Booking";
import { Car } from "../models/Car";
import { Location } from "../models/Location";
import { Setting } from "../models/Setting";
import { getNextSequence } from "../models/Counter";
import { BookingStatus } from "../types/enums";
import { ApiError } from "../utils/ApiError";
import { totalBeforeAdminDiscount } from "./adminDiscount.service";
import { bookingSummary } from "./bookingSummary.service";

/** Indian financial year (April–March) of a date, in IST: 2026-12-03 → "2627". */
export function financialYear(date: Date): string {
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${String(start).slice(2)}${String(start + 1).slice(2)}`;
}

/** Everything the customer is charged: the total without the refundable deposit. */
const chargesOf = (b: IBooking) => b.totalAmount - (b.securityDeposit ?? 0);

async function newInvoice(booking: IBooking) {
  const issuedAt = new Date();
  const fy = financialYear(issuedAt);
  const seq = await getNextSequence(`invoice-${fy}`);
  return { number: `INV-${fy}-${String(seq).padStart(4, "0")}`, issuedAt, issuedCharges: chargesOf(booking) };
}

/**
 * Gives the booking its final invoice (once). Sets it on the document; the
 * caller saves. Returns the invoice number.
 */
export async function attachInvoice(booking: IBooking): Promise<string> {
  if (!booking.invoice?.number) booking.invoice = await newInvoice(booking);
  return booking.invoice.number;
}

/**
 * For completed bookings that don't have an invoice yet (closed before this
 * feature). Written atomically so two simultaneous views get the same number.
 */
async function ensureStoredInvoice(booking: IBooking) {
  if (booking.invoice?.number) return booking.invoice;
  const invoice = await newInvoice(booking);
  await Booking.updateOne({ _id: booking._id, "invoice.number": { $exists: false } }, { $set: { invoice } });
  const fresh = await Booking.findById(booking._id).select("invoice");
  return fresh!.invoice!;
}

interface Line {
  label: string;
  amount: number;
}

export async function buildInvoice(booking: IBooking) {
  if (booking.status !== BookingStatus.COMPLETED) throw new ApiError(400, "The final invoice is available once the booking is completed.");
  const invoice = await ensureStoredInvoice(booking);

  const [summary, car, pickup, drop, settings] = await Promise.all([
    bookingSummary(booking),
    Car.findById(booking.car).select("name brand registrationNumber").lean(),
    Location.findById(booking.pickupLocation).select("city region").lean(),
    Location.findById(booking.dropLocation).select("city region").lean(),
    Setting.findOne({ key: "GLOBAL" }).select("companyName phone email address").lean(),
  ]);

  const deposit = booking.securityDeposit ?? 0;
  const closure = booking.closure?.closedAt ? booking.closure : undefined;
  const delivery = booking.homeDelivery?.requested ? booking.homeDelivery.fee : 0;
  const adminDiscount = booking.adminDiscount?.amount ?? 0;

  const extras: Line[] = [
    { label: "Home delivery", amount: delivery },
    { label: "Trip extension", amount: booking.extensionCharges ?? 0 },
    { label: closure ? `Extra km (${closure.extraKm} km × ₹${summary.extraKmRate})` : "Extra km", amount: closure?.extraKmCharge ?? 0 },
    { label: `Other charges${closure?.otherChargesNote ? ` — ${closure.otherChargesNote}` : ""}`, amount: closure?.otherCharges ?? 0 },
    ...(booking.damages ?? []).map((d) => ({ label: `Damage — ${d.partyDescription}`, amount: d.amount })),
    ...(booking.challans ?? []).map((c) => ({
      label: `Challan ${c.challanNumber} (${c.challanDate.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })})`,
      amount: c.amount,
    })),
    { label: "Tax", amount: booking.taxAmount ?? 0 },
  ].filter((l) => l.amount !== 0);

  // The rental is whatever the listed extras don't explain, so the lines always
  // add up to the booking total (offline bookings keep a single agreed amount).
  const charges = chargesOf(booking);
  const couponDiscount = booking.discountAmount ?? 0;
  const rental = totalBeforeAdminDiscount(booking) - deposit + couponDiscount - extras.reduce((s, l) => s + l.amount, 0);

  const lines: Line[] = [
    { label: `Car rental (${booking.durationHours} hours)`, amount: rental },
    ...extras,
    ...(couponDiscount ? [{ label: "Coupon discount", amount: -couponDiscount }] : []),
    ...(adminDiscount
      ? [{ label: `Discount${booking.adminDiscount!.type === "PERCENTAGE" ? ` (${booking.adminDiscount!.value}%)` : ""}`, amount: -adminDiscount }]
      : []),
  ];

  const collections = booking.payment.collections ?? [];

  return {
    number: invoice.number,
    issuedAt: invoice.issuedAt,
    revised: invoice.issuedCharges !== charges,
    company: {
      name: settings?.companyName || "Ride to Road",
      phone: settings?.phone,
      email: settings?.email,
      address: settings?.address,
    },
    customer: { name: booking.customerName, mobile: booking.mobile, email: booking.email, address: booking.address },
    booking: {
      bookingId: booking.bookingId,
      car: car ? `${car.brand} ${car.name}` : "—",
      registrationNumber: car?.registrationNumber,
      pickupAt: booking.pickupAt,
      dropAt: booking.dropAt,
      closedAt: closure?.closedAt,
      pickup: pickup ? `${pickup.city}, ${pickup.region}` : "—",
      drop: drop ? `${drop.city}, ${drop.region}` : "—",
      source: booking.tripFrom,
      destination: booking.tripTo,
      kmDriven: closure?.kmDriven,
      includedKm: closure?.includedKm,
      kmAdjustment: booking.kmAdjustment?.km,
    },
    lines,
    totalCharges: charges,
    deposit: {
      collected: deposit,
      refunded: booking.depositRefund?.amount,
      refundedAt: booking.depositRefund?.refundedAt,
      retained: booking.depositRefund ? summary.depositRetained : undefined,
    },
    payments: collections.map((c) => ({ mode: c.mode, method: c.method, amount: c.amount, receivedAt: c.receivedAt, reference: c.reference })),
    amountReceived: summary.amountReceived,
    balanceDue: summary.balanceDue,
    owedToCustomer: summary.owedToCustomer,
  };
}
