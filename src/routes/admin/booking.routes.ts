import { Router } from "express";
import * as adminBookingController from "../../controllers/admin/booking.controller";
import { requirePermission } from "../../middleware/adminAuth";
import { validateBody } from "../../middleware/validate";
import { offlineBookingSchema, extendBookingSchema, extendQuoteSchema, reviewPaymentSchema, rejectPaymentSchema, collectPaymentSchema, editBookingSchema, closeBookingSchema, deleteBookingSchema, adminDiscountSchema } from "../../validators/booking.validator";

const router = Router();
router.use(requirePermission("bookings"));

router.get("/", adminBookingController.adminListBookings);
router.get("/pending-payments", adminBookingController.adminListPendingPayments);
router.post("/offline", validateBody(offlineBookingSchema), adminBookingController.adminCreateOfflineBooking);
router.get("/:id", adminBookingController.adminGetBooking);
router.patch("/:id", validateBody(editBookingSchema), adminBookingController.adminEditBooking);
router.patch("/:id/discount", validateBody(adminDiscountSchema), adminBookingController.adminApplyBookingDiscount);
router.delete("/:id", validateBody(deleteBookingSchema), adminBookingController.adminDeleteBooking);
router.post("/:id/close", validateBody(closeBookingSchema), adminBookingController.adminCloseBooking);
router.patch("/:id/status", adminBookingController.adminUpdateBookingStatus);
router.patch("/:id/notes", adminBookingController.adminAddBookingNote);
router.post("/:id/extend/quote", validateBody(extendQuoteSchema), adminBookingController.adminQuoteExtension);
router.post("/:id/payment/collect", validateBody(collectPaymentSchema), adminBookingController.adminCollectPayment);
router.post("/:id/extend", validateBody(extendBookingSchema), adminBookingController.adminExtendBooking);
router.post("/:id/payment/verify", validateBody(reviewPaymentSchema), adminBookingController.adminVerifyPayment);
router.post("/:id/payment/reject", validateBody(rejectPaymentSchema), adminBookingController.adminRejectPayment);
router.post("/:id/cancel", adminBookingController.adminCancelBooking);

export default router;
