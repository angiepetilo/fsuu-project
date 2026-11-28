import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import api from "@/lib/axios";
import notify from "@/lib/notify";
import { formatDate } from "@/lib/dateUtils";
import AlertModal from "@/components/ui/AlertModal";
import { PageLoader } from "@/components/ui/page-loader";
import EquipmentBorrowDetailModal from "./components/EquipmentBorrowDetailModal";
import { AlertCircle, ChevronLeft } from "lucide-react";

export default function EquipmentBorrowDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  // Try to use borrowing passed via router state for instant first-paint
  const [selected, setSelected] = useState(() => location.state?.borrowing || null);
  const [loading, setLoading] = useState(() => !location.state?.borrowing);
  const [error, setError] = useState(null);
  const [actionLoading, setActionLoading] = useState(null);
  const [showNotifyModal, setShowNotifyModal] = useState(false);
  const [notifyReason, setNotifyReason] = useState("");
  const [completeSuccessModal, setCompleteSuccessModal] = useState({
    open: false,
    title: "",
    message: "",
  });

  const handleBack = () => {
    const returnPath = location.state?.from || "/general/equipment-borrowings";
    navigate(returnPath, { state: location.state });
  };

  // Fetch record on mount or when id changes (also ensures freshest state on direct navigation/reload)
  useEffect(() => {
    let isMounted = true;
    const fetchBorrowing = async () => {
      if (!id) return;
      try {
        if (!selected) setLoading(true);
        const res = await api.get(`/avr-equipment-borrowings/${id}`);
        if (isMounted) {
          setSelected(res.data);
          setError(null);
        }
      } catch (err) {
        if (isMounted) {
          console.error("Failed to load equipment borrowing record:", err);
          setError(err.response?.data?.message || "Failed to load equipment borrowing record.");
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchBorrowing();
    return () => { isMounted = false; };
  }, [id]);

  const handleAction = async (recordId, type, payload = {}) => {
    setActionLoading(`${recordId}-${type}`);
    try {
      const dataPayload = { ...payload };
      if (type === "reject" && !dataPayload.remarks) {
        dataPayload.remarks = dataPayload.rejection_reason || dataPayload.reason || "Borrow request rejected by admin";
      }

      const res = await api.post(`/avr-equipment-borrowings/${recordId}/${type}`, dataPayload);
      const updatedRecord = res.data && typeof res.data === "object" ? res.data : {};
      const statusMap = {
        approve: "approved",
        reject: "rejected",
        cancel: "cancelled",
        ongoing: "on-going",
        inspection: "inspection",
        complete: "completed",
      };
      const newStatus = statusMap[type] || type;
      const refCode = selected?.reference_code || selected?.tracking_number?.reference_code || `EQ-${recordId}`;

      if (type === "complete") {
        setCompleteSuccessModal({
          open: true,
          title: "Successfully Completed",
          message: `Borrowing request (${refCode}) has been successfully completed and archived to the History Log. An equipment clearance receipt has been sent to the borrower.`,
        });
        setSelected((prev) => ({
          ...prev,
          ...updatedRecord,
          status: newStatus,
          tracking_number: prev?.tracking_number ? { ...prev.tracking_number, status: newStatus } : { status: newStatus },
        }));
      } else if (type === "reject") {
        notify.error("Borrow Request Rejected", `Borrowing request (${refCode}) rejected and transferred to History Log.`);
        setTimeout(() => handleBack(), 1200);
      } else if (type === "cancel") {
        notify.warning("Borrow Request Cancelled", `Borrowing request (${refCode}) cancelled and transferred to History Log.`);
        setTimeout(() => handleBack(), 1200);
      } else if (type === "approve") {
        notify.success("Borrow Request Approved", `Borrowing request (${refCode}) has been approved.`);
        setSelected((prev) => ({
          ...prev,
          ...updatedRecord,
          status: newStatus,
          tracking_number: prev?.tracking_number ? { ...prev.tracking_number, status: newStatus } : { status: newStatus },
        }));
      } else if (type === "ongoing") {
        notify.info("Equipment Released", `Items for (${refCode}) marked as released to borrower.`);
        setSelected((prev) => ({
          ...prev,
          ...updatedRecord,
          status: newStatus,
          tracking_number: prev?.tracking_number ? { ...prev.tracking_number, status: newStatus } : { status: newStatus },
        }));
      } else if (type === "inspection") {
        notify.info("Return Inspection", `Borrowing request (${refCode}) is now under post-equipment return inspection.`);
        setSelected((prev) => ({
          ...prev,
          ...updatedRecord,
          status: newStatus,
          tracking_number: prev?.tracking_number ? { ...prev.tracking_number, status: newStatus } : { status: newStatus },
        }));
      } else {
        notify.success("Status Updated", `Borrowing request (${refCode}) updated to ${newStatus}.`);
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

  const handleSendNotification = () => {
    if (!notifyReason.trim()) {
      notify.warning("Please enter a notification reason.");
      return;
    }
    notify.info("Notification Sent", `Notification sent: ${notifyReason}`);
    setShowNotifyModal(false);
    setNotifyReason("");
  };

  if (loading && !selected) {
    return (
      <div className="py-24 flex flex-col items-center justify-center gap-3">
        <PageLoader message="Loading equipment borrowing details..." />
      </div>
    );
  }

  if (error || !selected) {
    return (
      <div className="max-w-xl mx-auto py-16 px-4 text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center">
          <AlertCircle size={24} />
        </div>
        <h2 className="text-lg font-bold text-slate-800 dark:text-white">Record Not Found</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {error || "The requested equipment borrowing record could not be loaded or may have been deleted."}
        </p>
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer shadow-xs"
        >
          <ChevronLeft size={16} />
          Return to Equipment Borrowings
        </button>
      </div>
    );
  }

  return (
    <div className="w-full">
      <EquipmentBorrowDetailModal
        selected={selected}
        setSelected={setSelected}
        formatDate={formatDate}
        showNotifyModal={showNotifyModal}
        setShowNotifyModal={setShowNotifyModal}
        notifyReason={notifyReason}
        setNotifyReason={setNotifyReason}
        handleSendNotification={handleSendNotification}
        handleAction={handleAction}
        actionLoading={actionLoading}
        setActionLoading={setActionLoading}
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
