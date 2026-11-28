import { useState, useEffect } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import api from "@/lib/axios";
import notify from "@/lib/notify";
import { formatDate, formatTimeRange12 } from "@/lib/dateUtils";
import AlertModal from "@/components/ui/AlertModal";
import { PageLoader } from "@/components/ui/page-loader";
import VenueBookingDetailModal from "./components/VenueBookingDetailModal";
import { AlertCircle, ChevronLeft } from "lucide-react";

export default function VenueBookingDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  // Try to use booking passed via router state for instant first-paint
  const [selected, setSelected] = useState(() => location.state?.booking || null);
  const [loading, setLoading] = useState(() => !location.state?.booking);
  const [error, setError] = useState(null);
  const [actionLoading, setActionLoading] = useState(null);
  const [showRejectForm, setShowRejectForm] = useState(false);
  const [rejectionComments, setRejectionComments] = useState("");
  const [feedbackMessage, setFeedbackMessage] = useState(null);
  const [inspectionStatus, setInspectionStatus] = useState("clean");
  const [violationNotes, setViolationNotes] = useState("");
  const [evidencePhoto, setEvidencePhoto] = useState(null);
  const [completeSuccessModal, setCompleteSuccessModal] = useState({
    open: false,
    title: "",
    message: "",
  });

  const handleBack = () => {
    const returnPath = location.state?.from || "/general/venue-bookings";
    navigate(returnPath, { state: location.state });
  };

  // Fetch record on mount or when id changes
  useEffect(() => {
    let isMounted = true;
    const fetchBooking = async () => {
      if (!id) return;
      try {
        if (!selected) setLoading(true);
        const res = await api.get(`/avr-venue-bookings/${id}`);
        if (isMounted) {
          setSelected(res.data);
          setError(null);
        }
      } catch (err) {
        if (isMounted) {
          console.error("Failed to load venue booking record:", err);
          setError(err.response?.data?.message || "Failed to load venue booking record.");
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchBooking();
    return () => { isMounted = false; };
  }, [id]);

  const handleAction = async (bookingId, action, customData = {}) => {
    setActionLoading(`${bookingId}-${action}`);
    try {
      const endpoint = `/avr-venue-bookings/${bookingId}/${action}`;
      const payload = { ...customData };
      if (action === "reject") {
        const comment = customData.remarks || customData.rejection_reason || rejectionComments || "Venue reservation rejected by admin";
        payload.remarks = comment;
        payload.rejection_reason = comment;
      }

      const res = await api.post(endpoint, payload);
      const updatedRecord = res.data && typeof res.data === "object" ? res.data : {};
      const statusMap = {
        approve: "approved",
        ongoing: "on-going",
        complete: "completed",
        reject: "rejected",
        cancel: "cancelled",
        "mark-incomplete": "incomplete",
      };
      const newStatus = statusMap[action] || action;
      const refCode = selected?.reference_code || selected?.tracking_number?.reference_code || `TRK-AVR${bookingId}`;
      const timeNow = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: true });

      if (action === "complete") {
        setCompleteSuccessModal({
          open: true,
          title: "Successfully Completed",
          message: `Venue booking reservation (${refCode}) has been successfully completed and archived to the History Log.`,
        });
        setSelected((prev) => ({
          ...prev,
          ...updatedRecord,
          status: newStatus,
          tracking_number: prev?.tracking_number ? { ...prev.tracking_number, status: newStatus } : { status: newStatus },
        }));
      } else if (action === "reject") {
        notify.error("Reservation Rejected", `Venue booking (${refCode}) rejected and transferred to History Log.`);
        setTimeout(() => handleBack(), 1200);
      } else if (action === "cancel") {
        notify.warning("Reservation Cancelled", `Venue booking (${refCode}) cancelled and transferred to History Log.`);
        setTimeout(() => handleBack(), 1200);
      } else if (action === "mark-incomplete") {
        notify.warning("Marked Incomplete", `Venue booking (${refCode}) marked incomplete. Alert email sent with 24-48h deadline.`);
        setSelected((prev) => ({
          ...prev,
          ...updatedRecord,
          status: newStatus,
          tracking_number: prev?.tracking_number ? { ...prev.tracking_number, status: newStatus } : { status: newStatus },
        }));
      } else if (action === "approve") {
        notify.success("Reservation Approved", `Venue booking (${refCode}) has been approved.`);
        setSelected((prev) => ({
          ...prev,
          ...updatedRecord,
          status: newStatus,
          tracking_number: prev?.tracking_number ? { ...prev.tracking_number, status: newStatus } : { status: newStatus },
        }));
      } else if (action === "ongoing") {
        notify.info("Event Started", `[${refCode}] Started at ${timeNow}`);
        setSelected((prev) => ({
          ...prev,
          ...updatedRecord,
          status: newStatus,
          tracking_number: prev?.tracking_number ? { ...prev.tracking_number, status: newStatus } : { status: newStatus },
        }));
      } else if (action === "post-inspection") {
        notify.info("Post-Event Inspection", `[${refCode}] Ready for post-event verification.`);
        setSelected((prev) => ({
          ...prev,
          ...updatedRecord,
          status: newStatus,
          tracking_number: prev?.tracking_number ? { ...prev.tracking_number, status: newStatus } : { status: newStatus },
        }));
      } else {
        notify.success("Status Updated", `Venue booking (${refCode}) updated to ${newStatus}.`);
        setSelected((prev) => ({
          ...prev,
          ...updatedRecord,
          status: newStatus,
        }));
      }
    } catch (err) {
      notify.error("Action Failed", err.response?.data?.message || "Failed to process action.");
    } finally {
      setActionLoading(null);
    }
  };

  if (loading && !selected) {
    return (
      <div className="py-24 flex flex-col items-center justify-center gap-3">
        <PageLoader message="Loading venue booking details..." />
      </div>
    );
  }

  if (error || !selected) {
    return (
      <div className="max-w-xl mx-auto py-16 px-4 text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center">
          <AlertCircle size={24} />
        </div>
        <h2 className="text-lg font-bold text-slate-800 dark:text-white">Reservation Not Found</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {error || "The requested venue booking record could not be loaded or may have been deleted."}
        </p>
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer shadow-xs"
        >
          <ChevronLeft size={16} />
          Return to Venue Bookings
        </button>
      </div>
    );
  }

  return (
    <div className="w-full">
      <VenueBookingDetailModal
        selected={selected}
        setSelected={setSelected}
        formatDate={formatDate}
        formatTimeRange={formatTimeRange12}
        feedbackMessage={feedbackMessage}
        showRejectForm={showRejectForm}
        setShowRejectForm={setShowRejectForm}
        rejectionComments={rejectionComments}
        setRejectionComments={setRejectionComments}
        handleAction={handleAction}
        actionLoading={actionLoading}
        setActionLoading={setActionLoading}
        inspectionStatus={inspectionStatus}
        setInspectionStatus={setInspectionStatus}
        violationNotes={violationNotes}
        setViolationNotes={setViolationNotes}
        evidencePhoto={evidencePhoto}
        setEvidencePhoto={setEvidencePhoto}
        isPage={true}
        onBack={handleBack}
      />

      {/* Completion Confirmation Dialog */}
      <AlertModal
        open={completeSuccessModal.open}
        onClose={() => {
          setCompleteSuccessModal({ open: false, title: "", message: "" });
          handleBack();
        }}
        variant="success"
        title={completeSuccessModal.title || "Successfully Completed"}
        message={completeSuccessModal.message}
        buttonLabel="Done & Return to List"
        buttonClassName="mt-5 w-full py-2.5 min-h-[42px] bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-xs transition-colors cursor-pointer"
      />
    </div>
  );
}
