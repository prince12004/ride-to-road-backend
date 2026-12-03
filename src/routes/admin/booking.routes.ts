import { Router } from "express";
import * as adminBookingController from "../../controllers/admin/booking.controller";
import { requirePermission } from "../../middleware/adminAuth";
import { validateBody } from "../../middleware/validate";
import * as settlement from "../../controllers/admin/bookingSettlement.controller";
import { damageSchema, challanSchema, securityDepositSchema, depositRefundSchema, kmAdjustmentSchema, offlineBookingSchema, extendBookingSchema, extendQuoteSchema, reviewPaymentSchema, rejectPaymentSchema, collectPaymentSchema, editBookingSchema, closeBookingSchema, deleteBookingSchema, adminDiscountSchema } from "../../validators/booking.validator";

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

router.get("/:id/invoice", adminBookingController.adminGetInvoice);
router.put("/:id/km-adjustment", validateBody(kmAdjustmentSchema), settlement.setKmAdjustment);
router.post("/:id/damages", validateBody(damageSchema), settlement.addDamage);
router.delete("/:id/damages/:itemId", settlement.removeDamage);
router.post("/:id/challans", validateBody(challanSchema), settlement.addChallan);
router.delete("/:id/challans/:itemId", settlement.removeChallan);
router.put("/:id/security-deposit", validateBody(securityDepositSchema), settlement.setSecurityDeposit);
router.put("/:id/deposit-refund", validateBody(depositRefundSchema), settlement.setDepositRefund);
router.delete("/:id/deposit-refund", settlement.removeDepositRefund);

export default router;
