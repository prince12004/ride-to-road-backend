import { Types } from "mongoose";
import { Booking } from "../models/Booking";
import { ACTIVE_BOOKING_STATUSES, BookingStatus, PaymentMethod } from "../types/enums";

/**
 * Bookings that reserve their car: confirmed / assigned / active ones, and
 * Cash-on-Delivery bookings waiting for payment at pickup (otherwise a second
 * customer could book the same car for the same dates).
 */
export function holdsCarFilter() {
  return {
    $or: [{ status: { $in: ACTIVE_BOOKING_STATUSES } }, { status: BookingStatus.PAYMENT_PENDING, "payment.method": PaymentMethod.COD }],
  };
}

interface AvailabilityParams {
  carId: string | Types.ObjectId;
  pickupAt: Date;
  dropAt: Date;
  excludeBookingId?: string | Types.ObjectId;
}

/** Two intervals [a1,a2) and [b1,b2) overlap iff a1 < b2 AND b1 < a2. */
export async function isCarAvailable({ carId, pickupAt, dropAt, excludeBookingId }: AvailabilityParams): Promise<boolean> {
  const query: Record<string, unknown> = {
    car: carId,
    ...holdsCarFilter(),
    pickupAt: { $lt: dropAt },
    dropAt: { $gt: pickupAt },
  };
  if (excludeBookingId) query._id = { $ne: excludeBookingId };

  const conflict = await Booking.findOne(query).lean();
  return !conflict;
}

/** Location fields needed to decide whether a car is offered there. */
type CityRef = { _id: Types.ObjectId | string; showAllCars?: boolean };
type CarCities = { location: Types.ObjectId | string; allCities?: boolean; cities?: (Types.ObjectId | string)[] };

/**
 * Is the car offered in this city? Yes when the car is marked "All cities",
 * the city lists the whole fleet (Location.showAllCars), or the city is the
 * car's base location or one of its extra cities.
 */
export function isCarOfferedIn(car: CarCities, city: CityRef): boolean {
  if (car.allCities || city.showAllCars) return true;
  const id = String(city._id);
  return String(car.location) === id || (car.cities ?? []).some((c) => String(c) === id);
}

/** India has no DST, so IST is always UTC+05:30. */
const IST_OFFSET_MINUTES = 330;

/**
 * Turns the date ("YYYY-MM-DD") and time ("HH:MM" or "h:mm AM") a customer
 * picked into an instant, always read as India time — never the server's own
 * time zone (the VPS runs on UTC).
 */
export function combineDateAndTime(dateStr: string, timeStr: string): Date {
  const [time, meridiem] = timeStr.trim().split(/\s+/);
  let [hours, minutes] = time.split(":").map(Number);

  if (meridiem) {
    const upper = meridiem.toUpperCase();
    if (upper === "PM" && hours < 12) hours += 12;
    if (upper === "AM" && hours === 12) hours = 0;
  }

  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!ymd) return new Date(NaN);
  const [, y, m, d] = ymd.map(Number);
  return new Date(Date.UTC(y, m - 1, d, hours, (minutes || 0) - IST_OFFSET_MINUTES));
}
