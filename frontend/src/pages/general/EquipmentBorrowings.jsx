import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from "react";
import { useOutletContext, useLocation, useNavigate } from "react-router-dom";
import api from "@/lib/axios";
import notify from "@/lib/notify";
import AlertModal from "@/components/ui/AlertModal";
import {
  AlertCircle, Eye, ChevronLeft, ChevronRight, Search, X, Filter, AlertTriangle,
} from "lucide-react";
import { PageLoader } from "@/components/ui/page-loader";
import { StatusBadge, OverdueBadge } from "@/components/ui/status-badge";
import FilterDropdown from "@/components/ui/FilterDropdown";
import { formatDate, formatTimeRange12 } from "@/lib/dateUtils";
import { getOverdueMinutes } from "@/lib/dateTimeUtils";

import { usePermissions } from "@/hooks/usePermissions";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";

const EquipmentBorrowDetailModal = lazy(() => import("./components/EquipmentBorrowDetailModal"));

const getTodayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const getStartOfWeekStr = () => {
  const d = new Date();
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(d.setDate(diff));
  return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, "0")}-${String(monday.getDate()).padStart(2, "0")}`;
};

const getEndOfWeekStr = () => {
  const d = new Date();
  const day = d.getDay();
  const diff = 7 - day;
  d.setDate(d.getDate() + diff);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const formatBorrowEquipmentTypes = (b) => {
  if (!b) return "-";

  // 1. Check structured items.equipmentType
  const structItems = b.items || b.equipment_items || b.equipmentItems || b.borrowed_items;
  if (Array.isArray(structItems) && structItems.length > 0) {
    const list = structItems.map(item => {
      const name = item.equipment_type?.eq_name || item.equipment_type?.name || item.equipmentType?.eq_name || item.equipmentType?.name || item.name || item.equipment_name || item.item_name || item.others_specify;
      const qty = item.quantity_requested || item.quantity;
      if (!name) return null;
      return qty && qty > 1 ? `${name} (${qty})` : name;
    }).filter(Boolean);
    if (list.length > 0) return list.join(", ");
  }

  // 2. Direct equipment_type or name fields (excluding fallback generic text)
  const directName = b.equipment_type?.eq_name || b.equipment_type?.name || b.equipmentType?.eq_name || b.equipmentType?.name || b.equipment_name || b.item_name;
  if (directName && directName !== "Audio Visual Gear" && directName.trim() !== "") {
    return directName;
  }

  // 3. Check equipment_types column (array or string)
  if (b.equipment_types) {
    if (Array.isArray(b.equipment_types) && b.equipment_types.length > 0) {
      return b.equipment_types.filter(Boolean).join(", ");
    }
    if (typeof b.equipment_types === "string" && b.equipment_types.trim()) {
      try {
        const parsed = JSON.parse(b.equipment_types);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.filter(Boolean).join(", ");
      } catch {
        const clean = b.equipment_types.trim();
        if (clean && !["none", "n/a", "no", "—", "-", "null", "undefined"].includes(clean.toLowerCase())) {
          return clean;
        }
      }
    }
  }

  // 4. Fallback: If assigned_units has barcodes, count them
  const au = b.assigned_units;
  if (au) {
    let barcodes = [];
    if (Array.isArray(au)) barcodes = au.filter(Boolean);
    else if (typeof au === "object" && au !== null) barcodes = Object.values(au).filter(Boolean);
    else if (typeof au === "string") {
      try {
        const p = JSON.parse(au);
        if (Array.isArray(p)) barcodes = p.filter(Boolean);
        else if (typeof p === "object" && p !== null) barcodes = Object.values(p).filter(Boolean);
      } catch {}
    }
    if (barcodes.length > 0) {
      return `${barcodes.length} unit${barcodes.length > 1 ? 's' : ''}`;
    }
  }

  if (directName) return directName;

  return "-";
};

export default function EquipmentBorrowings() {
  const { hasPermission } = usePermissions();
  const context = useOutletContext();
  const location = useLocation();
  const navigate = useNavigate();
  const officeScope = context?.adminOffice || context?.selectedOffice || "All Offices";

  const [borrowings, setBorrowings] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem("fsuu_cache_equip_borrowings") || "[]");
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(() => {
    try {
      return !sessionStorage.getItem("fsuu_cache_equip_borrowings");
    } catch {
      return true;
    }
  });
  const [actionLoading, setActionLoading] = useState(null);
  const [error, setError] = useState(null);

  // Filters & Search (with state restoration from location.state when returning from detail page)
  const restoredState = location.state || {};
  const initialStatus = new URLSearchParams(location.search).get("status") || restoredState.statusFilter || "all";
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [dateFilter, setDateFilter] = useState(restoredState.dateFilter || "all"); // "all" | "borrow_today" | "due_today" | "this_week" | "custom"
  const [customDateFrom, setCustomDateFrom] = useState(restoredState.customDateFrom || "");
  const [customDateTo, setCustomDateTo] = useState(restoredState.customDateTo || "");
  const [searchQuery, setSearchQuery] = useState(restoredState.searchQuery || "");
  const [sortBy, setSortBy] = useState(restoredState.sortBy || "due_asc"); // "due_asc" | "borrow_asc" | "created_desc"


  // Detail Modal & Notification Modal State (Decoupled from list array reference)
  const [selectedId, setSelectedId] = useState(null);
  const [showNotifyModal, setShowNotifyModal] = useState(false);
  const [notifyReason, setNotifyReason] = useState("");
  const [feedbackMsg, setFeedbackMsg] = useState(null);
  const [completeSuccessModal, setCompleteSuccessModal] = useState({
    open: false,
    title: "",
    message: "",
  });
  const handledTargetRef = useRef(null);

  const clearDeepLinkUrl = useCallback(() => {
    try {
      if (window.history.replaceState) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
      if (location.state?.selectedId) {
        location.state.selectedId = null;
      }
    } catch {}
  }, [location.state]);

  const selected = borrowings.find((b) => String(b.id) === String(selectedId)) || null;

  const setSelected = (val) => {
    if (!val) {
      setSelectedId(null);
      clearDeepLinkUrl();
    } else if (typeof val === "function") {
      setBorrowings(prev => {
        const currentItem = prev.find(b => String(b.id) === String(selectedId));
        if (!currentItem) return prev;
        const updated = val(currentItem);
        return prev.map(b => String(b.id) === String(selectedId) ? { ...b, ...updated } : b);
      });
    } else if (val.id) {
      setSelectedId(val.id);
      setBorrowings(prev => prev.map(b => String(b.id) === String(val.id) ? { ...b, ...val } : b));
    } else {
      setSelectedId(null);
      clearDeepLinkUrl();
    }
  };
  const [currentPage, setCurrentPage] = useState(restoredState.page || 1);
  const [isSyncing, setIsSyncing] = useState(false);
  const [physicalUnits, setPhysicalUnits] = useState([]);
  const ITEMS_PER_PAGE = 10;

  const handleViewBorrowing = useCallback((b) => {
    const isSysad = location.pathname.startsWith("/sysad");
    const basePath = isSysad ? "/sysad/equipment-borrowing" : "/general/equipment-borrowing";
    navigate(`${basePath}/${b.id}`, {
      state: {
        from: location.pathname + location.search,
        page: currentPage,
        statusFilter,
        dateFilter,
        customDateFrom,
        customDateTo,
        searchQuery,
        sortBy,
        borrowing: b,
      }
    });
  }, [location.pathname, location.search, currentPage, statusFilter, dateFilter, customDateFrom, customDateTo, searchQuery, sortBy, navigate]);

  const fetchBorrowings = useCallback(async (isSilent = false) => {
    if (!hasPermission("equipment_borrowing")) {
      setLoading(false);
      return;
    }
    if (!isSilent) setIsSyncing(true);
    setError(null);
    try {
      const [borrowsRes, unitsRes] = await Promise.allSettled([
        api.get("/avr-equipment-borrowings"),
        api.get("/general/equipment-units")
      ]);

      if (borrowsRes.status === "fulfilled") {
        const data = borrowsRes.value.data?.data ?? (Array.isArray(borrowsRes.value.data) ? borrowsRes.value.data : []);
        setBorrowings(data);
        try {
          sessionStorage.setItem("fsuu_cache_equip_borrowings", JSON.stringify(data));
        } catch {}
      }
      if (unitsRes.status === "fulfilled") {
        const uData = Array.isArray(unitsRes.value.data) ? unitsRes.value.data : (unitsRes.value.data?.data || []);
        setPhysicalUnits(uData);
        try {
          sessionStorage.setItem("fsuu_cache_physical_units", JSON.stringify(uData));
        } catch {}
      }
    } catch {
      setError("Unable to sync equipment borrowings data.");
    } finally {
      setLoading(false);
      setIsSyncing(false);
    }
  }, []);

  useRealtimeSync(fetchBorrowings, {
    interval: 30000,
    customEvents: [
      "equipment_borrowings_updated",
      "booking_status_updated",
      "equipment_inventory_updated",
      "fsuu_booking_created",
    ],
  });

  // Cross-tab real-time sync via storage events
  useEffect(() => {
    const handleStorage = (e) => {
      if (
        e.key === "fsuu_booking_status_updated_ping" ||
        e.key === "fsuu_booking_created_ping" ||
        e.key === "fsuu_realtime_sync_ping"
      ) {
        fetchBorrowings(true);
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [fetchBorrowings]);

  // Deep-link from notification navigation
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const targetId = params.get("id") || location.state?.selectedId;
    const targetRef = params.get("trk") || params.get("ref");
    const paramStatus = params.get("status");
    if (paramStatus && ["pending", "approved", "ongoing", "incomplete"].includes(paramStatus)) {
      setStatusFilter(paramStatus);
    }
    if (!targetId && !targetRef) return;

    const targetKey = `${targetId || ""}-${targetRef || ""}`;
    if (handledTargetRef.current === targetKey) return;

    // 1. Try finding in loaded borrowings list
    if (borrowings.length > 0) {
      const match = borrowings.find(b => 
        (targetId && String(b.id) === String(targetId)) ||
        (targetRef && (b.reference_code === targetRef || b.tracking_number?.reference_code === targetRef))
      );
      if (match) {
        handledTargetRef.current = targetKey;
        setSelectedId(match.id);
        const matchStatus = (match.status || match.tracking_number?.status || "").toLowerCase();
        // Keep current statusFilter or 'all' unless an explicit ?status= parameter was passed in URL
        if (paramStatus && ["pending", "approved", "ongoing", "incomplete"].includes(paramStatus)) {
          setStatusFilter(paramStatus);
        }
        return;
      }
    }

    // 2. Fallback: Fetch specific borrowing directly if not found in active list (e.g. completed, returned, damaged)
    let isSubscribed = true;
    const fetchTargetBorrowing = async () => {
      try {
        let record = null;
        if (targetId) {
          const res = await api.get(`/avr-equipment-borrowings/${targetId}`);
          record = res.data?.data || res.data;
        } else if (targetRef) {
          const res = await api.get("/avr-equipment-borrowings", {
            params: { search: targetRef, include_returned: 1, academic_term_id: "all", all: 1 }
          });
          const list = res.data?.data ?? (Array.isArray(res.data) ? res.data : []);
          record = list.find(b => b.reference_code === targetRef || b.tracking_number?.reference_code === targetRef) || list[0];
        }

        if (isSubscribed && record && record.id) {
          handledTargetRef.current = targetKey;
          setBorrowings(prev => {
            if (prev.some(b => String(b.id) === String(record.id))) return prev;
            return [record, ...prev];
          });
          setSelectedId(record.id);
          const matchStatus = (record.status || record.tracking_number?.status || "").toLowerCase();
          // Keep current statusFilter or 'all' unless an explicit ?status= parameter was passed in URL
          if (paramStatus && ["pending", "approved", "ongoing", "incomplete"].includes(paramStatus)) {
            setStatusFilter(paramStatus);
          }
        }
      } catch (err) {
        console.warn("Could not deep-link fetch target equipment borrowing:", err);
      }
    };

    fetchTargetBorrowing();

    return () => {
      isSubscribed = false;
    };
  }, [location.search, location.state, borrowings.length]);

  const selectedOfficeId = context?.selectedOfficeId;

  // Active borrowings list and counts memoized
  const { activeBorrowings, countPending, countIncomplete, countApproved, countOngoing } = useMemo(() => {
    const active = borrowings.filter(b => {
      const s = (b.status || b.tracking_number?.status || "").toLowerCase();
      return !["completed", "rejected", "cancelled", "damaged", "lost", "late return", "returned late"].includes(s);
    });
    return {
      activeBorrowings: active,
      countPending: active.filter(b => ["pending", "incomplete"].includes((b.status || "").toLowerCase())).length,
      countIncomplete: active.filter(b => (b.status || "").toLowerCase() === "incomplete").length,
      countApproved: active.filter(b => (b.status || "").toLowerCase() === "approved").length,
      countOngoing: active.filter(b => ["ongoing", "on-going", "released"].includes((b.status || "").toLowerCase())).length,
    };
  }, [borrowings]);

  // Filter active borrowings memoized
  const filteredBorrowings = useMemo(() => {
    return borrowings.filter(b => {
      const s = (b.status || b.tracking_number?.status || "").toLowerCase();
      const notDone = !["completed", "rejected", "cancelled", "damaged", "lost", "late return", "returned late"].includes(s);
      if (!notDone) return false;

      // Status Filter
      if (statusFilter !== "all") {
        if (statusFilter === "pending" && s !== "pending" && s !== "incomplete") return false;
        if (statusFilter === "incomplete" && s !== "incomplete") return false;
        if (statusFilter === "approved" && s !== "approved") return false;
        if (statusFilter === "ongoing" && s !== "ongoing" && s !== "on-going" && s !== "released") return false;
      }

      // Office Scope
      if (selectedOfficeId && selectedOfficeId !== "all") {
        const offId = b.office_id || b.office?.id || b.items?.[0]?.equipment_type?.office_id || b.items?.[0]?.equipmentType?.office_id;
        const offName = b.office?.name || b.office_name || b.items?.[0]?.equipment_type?.office?.name;
        if (offId && String(offId) !== String(selectedOfficeId)) return false;
        if (offName && officeScope && officeScope !== "All Offices" && !offName.toLowerCase().includes(officeScope.toLowerCase())) {
          return false;
        }
      }

      // Date Filter
      const todayStr = getTodayStr();
      const borrowDate = (b.borrow_date || b.date_of_usage || b.date || "").substring(0, 10);
      const dueDate = (b.return_due_date || b.expected_return_date || b.reservation_end_date || borrowDate).substring(0, 10);

      if (dateFilter === "today") {
        if (borrowDate !== todayStr && dueDate !== todayStr) return false;
      } else if (dateFilter === "this_week") {
        const startOfWeek = getStartOfWeekStr();
        const endOfWeek = getEndOfWeekStr();
        const inBorrowWeek = borrowDate && borrowDate >= startOfWeek && borrowDate <= endOfWeek;
        const inDueWeek = dueDate && dueDate >= startOfWeek && dueDate <= endOfWeek;
        if (!inBorrowWeek && !inDueWeek) return false;
      } else if (dateFilter === "this_month") {
        const currentYearMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
        const inBorrowMonth = borrowDate && borrowDate.startsWith(currentYearMonth);
        const inDueMonth = dueDate && dueDate.startsWith(currentYearMonth);
        if (!inBorrowMonth && !inDueMonth) return false;
      }

      // Search Query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const ref = (b.reference_code || b.tracking_number?.reference_code || `EQUIP-REQ-${b.id}`).toLowerCase();
        const borrower = (b.borrower_name || b.filer_name || b.requestor || "").toLowerCase();
        const dept = (b.department || b.program_office || "").toLowerCase();
        const itemsStr = (b.items || []).map(it => it.equipment_type?.name || it.equipment_type?.eq_name || it.equipment_unit?.name || it.brand || it.model || "").join(" ").toLowerCase();
        const purpose = (b.purpose || "").toLowerCase();
        const eqTypes = formatBorrowEquipmentTypes(b).toLowerCase();
        if (!ref.includes(q) && !borrower.includes(q) && !dept.includes(q) && !itemsStr.includes(q) && !purpose.includes(q) && !eqTypes.includes(q)) {
          return false;
        }
      }

      return true;
    }).sort((a, b) => {
      if (sortBy === "created_desc") {
        return (new Date(b.created_at || 0).getTime()) - (new Date(a.created_at || 0).getTime());
      }
      if (sortBy === "borrow_asc") {
        const dateA = (a.borrow_date || a.date_of_usage || a.date || "").substring(0, 10);
        const dateB = (b.borrow_date || b.date_of_usage || b.date || "").substring(0, 10);
        return dateA.localeCompare(dateB);
      }
      // Default: due_asc (earliest due return first - urgent shift priority)
      const dueA = (a.return_due_date || a.expected_return_date || a.borrow_date || "").substring(0, 10);
      const dueB = (b.return_due_date || b.expected_return_date || b.borrow_date || "").substring(0, 10);
      return dueA.localeCompare(dueB);
    });
  }, [borrowings, statusFilter, selectedOfficeId, officeScope, dateFilter, searchQuery, sortBy]);

  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, dateFilter, searchQuery, sortBy]);

  const totalPages = useMemo(() => Math.max(1, Math.ceil(filteredBorrowings.length / ITEMS_PER_PAGE)), [filteredBorrowings.length]);
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const paginatedBorrowings = useMemo(() => {
    return filteredBorrowings.slice(startIndex, startIndex + ITEMS_PER_PAGE);
  }, [filteredBorrowings, startIndex]);

  const handleAction = async (id, type, payload = {}) => {
    setActionLoading(id + "-" + type);
    try {
      const dataPayload = { ...payload };
      if (type === "reject" && !dataPayload.remarks) {
        dataPayload.remarks = dataPayload.rejection_reason || dataPayload.reason || "Borrow request rejected by admin";
      }
      const res = await api.post(`/avr-equipment-borrowings/${id}/${type}`, dataPayload);

      const updatedRecord = res.data && typeof res.data === "object" ? res.data : {};
      const statusMap = {
        approve: "approved",
        reject: "rejected",
        cancel: "cancelled",
        ongoing: "on-going",
        inspection: "inspection",
        complete: "completed"
      };
      const newStatus = statusMap[type] || type;
      const refCode = selected?.reference_code || selected?.tracking_number?.reference_code || `EQ-${id}`;

      if (type === "complete") {
        setSelectedId(null); // Close modal automatically on complete!
        clearDeepLinkUrl();
        handledTargetRef.current = `${id}-completed`;
        setCompleteSuccessModal({
          open: true,
          title: "Successfully Completed",
          message: `Borrowing request (${refCode}) has been successfully completed and archived to the History Log. An equipment clearance receipt has been sent to the borrower.`,
        });
      } else if (type === "reject") {
        notify.error("Borrow Request Rejected", `Borrowing request (${refCode}) rejected and transferred to History Log.`);
        setSelectedId(null);
        clearDeepLinkUrl();
      } else if (type === "cancel") {
        notify.warning("Borrow Request Cancelled", `Borrowing request (${refCode}) cancelled and transferred to History Log.`);
        setSelectedId(null);
        clearDeepLinkUrl();
      } else if (type === "approve") {
        notify.success("Borrow Request Approved", `Borrowing request (${refCode}) has been approved.`);
      } else if (type === "ongoing") {
        notify.info("Equipment Released", `Items for (${refCode}) marked as released to borrower.`);
      } else if (type === "inspection") {
        notify.info("Return Inspection", `Borrowing request (${refCode}) is now under post-equipment return inspection.`);
      } else {
        notify.success("Status Updated", `Borrowing request (${refCode}) updated to ${newStatus}.`);
      }

      // Patch the specific borrowing record in-place
      setBorrowings((prev) =>
        prev.map((b) => {
          if (String(b.id) === String(id)) {
            const updatedTracking = b.tracking_number
              ? { ...b.tracking_number, status: newStatus }
              : { status: newStatus };
            return {
              ...b,
              ...updatedRecord,
              status: newStatus,
              rejection_reason: dataPayload.remarks || dataPayload.rejection_reason || b.rejection_reason,
              remarks: dataPayload.remarks || dataPayload.rejection_reason || b.remarks,
              tracking_number: updatedTracking,
              trackingNumber: updatedTracking,
            };
          }
          return b;
        })
      );

      // Invalidate cache and broadcast real-time sync across components and tabs
      fetchBorrowings(true);
      window.dispatchEvent(new Event("equipment_borrowings_updated"));
      window.dispatchEvent(new Event("booking_status_updated"));
      window.dispatchEvent(new Event("equipment_inventory_updated"));
      try {
        localStorage.setItem("fsuu_booking_status_updated_ping", JSON.stringify({
          type: "equipment_borrowing",
          id,
          status: newStatus,
          timestamp: Date.now()
        }));
      } catch {}
    } catch (err) {
      notify.error("Action Failed", err.response?.data?.message ?? "Action failed.");
    } finally {
      setActionLoading(null);
    }
  };

  const handleSendNotification = (item) => {
    if (!notifyReason.trim()) {
      notify.warning("Please enter a notification reason.");
      return;
    }
    showMsg(`Notification sent to admin: ${notifyReason}`);
    setShowNotifyModal(false);
    setNotifyReason("");
  };

  const showMsg = (msg) => {
    setFeedbackMsg(msg);
    setTimeout(() => setFeedbackMsg(null), 3000);
  };

  if (!hasPermission("equipment_borrowing")) {
    return (
      <div className="p-8 max-w-md mx-auto text-center space-y-3 mt-12 bg-white rounded-3xl border border-slate-200 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
          <AlertTriangle size={24} />
        </div>
        <h3 className="text-sm font-extrabold text-slate-900">Access Restricted</h3>
        <p className="text-xs text-slate-500 font-medium">
          You do not have permission to view or manage Equipment Borrowings.
        </p>
      </div>
    );
  }

  if (loading && borrowings.length === 0) return <PageLoader message="Loading Equipment Borrowings..." />;

  return (
    <div className="space-y-6">

      {feedbackMsg && (
        <div className="bg-emerald-500 text-white text-xs font-bold px-4 py-3 rounded-2xl flex items-center gap-2 shadow-sm animate-in fade-in">
          {feedbackMsg}
        </div>
      )}

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-3 text-rose-700 text-xs font-bold">
          <AlertCircle size={18} />{error}
        </div>
      )}



      {/* Search & Status Controls Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-3.5 shadow-xs">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          {/* Search Input */}
          <div className="relative flex-1 max-w-md">
            <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search tracking, borrower, department, item..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-8 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-medium focus:outline-none focus:border-blue-500 focus:bg-white dark:focus:bg-slate-900 text-slate-900 dark:text-white transition-all placeholder:text-slate-400"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Status Dropdown Filter (Capped at 5 visible items with scroll) */}
          <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
            <FilterDropdown
              value={statusFilter}
              onChange={(val) => {
                setStatusFilter(val);
                setCurrentPage(1);
              }}
              options={[
                { value: "all", label: "All Statuses" },
                { value: "pending", label: "Pending Review" },
                { value: "incomplete", label: "Incomplete" },
                { value: "approved", label: "Approved" },
                { value: "ongoing", label: "Ongoing" },
              ]}
              icon={Filter}
              title="Filter by Borrowing Status"
            />
            {(statusFilter !== "all" || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter("all");
                  setSearchQuery("");
                  setCurrentPage(1);
                }}
                className="text-[11px] font-bold text-rose-600 hover:text-rose-700 underline ml-1 cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Table & Mobile Cards Container */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        {/* Desktop Table (>= md) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-100">
                {["#", "Track Number", "Requestor", "Department", "Equipment Types", "Date", "Time", "Status", "Action"].map(h => (
                  <th key={h} className="px-4 py-3.5 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs font-semibold">
              {loading && borrowings.length === 0 ? (
                <tr>
                  <td colSpan={9} className="text-center py-12">
                    <div className="flex items-center justify-center gap-2 text-slate-400">
                      <div className="w-4 h-4 rounded-full border-2 border-slate-200 border-t-blue-600 animate-spin" />
                      <span className="text-xs font-semibold italic">Loading equipment borrowings...</span>
                    </div>
                  </td>
                </tr>
              ) : filteredBorrowings.length === 0 ? (
                <tr>
                  <td colSpan={9} className="text-center py-12 text-slate-400 font-semibold">
                    No equipment borrowings found.
                  </td>
                </tr>
              ) : paginatedBorrowings.map((b, idx) => {
                const refCode = b.tracking_number?.reference_code || b.reference_code || `EQUIP-REQ-${b.id}`;
                const requestor = b.filer_name || b.requestor_name || "—";
                const department = b.program_office || b.requestor_program_office || "—";
                const usageDate = formatDate(b.date_of_usage || b.start_datetime);
                const rawStart = b.time_start || b.start_datetime;
                const rawEnd = b.time_end || b.end_datetime;
                const timeRange = formatTimeRange12(rawStart, rawEnd);
                const currentStatus = b.status || b.tracking_number?.status || "pending";
                const displayIndex = startIndex + idx + 1;
                const isReleasedOrOngoing = ["ongoing", "on-going", "released", "in_use", "in-use", "borrowed"].includes(currentStatus.toLowerCase());
                const overdueMins = isReleasedOrOngoing ? getOverdueMinutes(b.date_of_usage || b.start_datetime, rawEnd) : 0;
                const eqTypes = formatBorrowEquipmentTypes(b);

                return (
                  <tr key={`eb-row-${b.id}`} className="hover:bg-slate-50/60 transition-colors">
                    <td className="px-4 py-3.5 font-bold text-slate-400">{displayIndex}</td>
                    <td className="px-4 py-3.5 font-mono text-xs font-bold text-blue-600 whitespace-nowrap">{refCode}</td>
                    <td className="px-4 py-3.5 font-extrabold text-slate-900">{requestor}</td>
                    <td className="px-4 py-3.5 text-slate-700">{department}</td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      {eqTypes !== "-" ? (
                        <span className="font-extrabold text-blue-700 dark:text-blue-400 bg-blue-50/80 dark:bg-blue-950/40 px-2.5 py-1 rounded-lg border border-blue-200/80 dark:border-blue-800/60 inline-block max-w-[220px] truncate" title={eqTypes}>
                          {eqTypes}
                        </span>
                      ) : (
                        <span className="font-bold text-slate-400">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap">{usageDate}</td>
                    <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap">{timeRange}</td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge status={currentStatus} />
                        {overdueMins > 0 && <OverdueBadge minutesOverdue={overdueMins} />}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <button
                        onClick={() => handleViewBorrowing(b)}
                        title="View Details"
                        className="p-2 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl font-extrabold text-xs transition-all cursor-pointer shadow-2xs"
                      >
                        <Eye size={16} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards View (< md) */}
        <div className="md:hidden divide-y divide-slate-100">
          {loading && borrowings.length === 0 ? (
            <div className="text-center py-10 text-slate-400">
              <div className="w-5 h-5 rounded-full border-2 border-slate-200 border-t-blue-500 animate-spin mx-auto mb-2" />
              <span className="text-xs font-semibold italic">Loading borrowings...</span>
            </div>
          ) : filteredBorrowings.length === 0 ? (
            <div className="text-center py-10 text-slate-400 text-xs font-semibold">
              No equipment borrowings found.
            </div>
          ) : (
            paginatedBorrowings.map((b) => {
              const refCode = b.tracking_number?.reference_code || b.reference_code || `EQUIP-REQ-${b.id}`;
              const requestor = b.filer_name || b.requestor_name || "—";
              const department = b.program_office || b.requestor_program_office || "—";
              const eqTypes = formatBorrowEquipmentTypes(b);
              const usageDate = formatDate(b.date_of_usage || b.start_datetime);
              const rawStart = b.time_start || b.start_datetime;
              const rawEnd = b.time_end || b.end_datetime;
              const timeRange = formatTimeRange12(rawStart, rawEnd);
              const currentStatus = b.status || b.tracking_number?.status || "pending";
              const isReleasedOrOngoing = ["ongoing", "on-going", "released", "in_use", "in-use", "borrowed"].includes(currentStatus.toLowerCase());
              const overdueMins = isReleasedOrOngoing ? getOverdueMinutes(b.date_of_usage || b.start_datetime, rawEnd) : 0;

              return (
                <div key={`eb-card-${b.id}`} className="p-4 space-y-3 bg-white hover:bg-slate-50/50 transition-colors">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-black text-blue-600 tracking-tight">{refCode}</span>
                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      <StatusBadge status={currentStatus} />
                      {overdueMins > 0 && <OverdueBadge minutesOverdue={overdueMins} />}
                    </div>
                  </div>
                  <div>
                    <h4 className="font-extrabold text-slate-900 text-sm">{requestor}</h4>
                    <p className="text-xs text-slate-500 font-semibold">{department}</p>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl text-xs space-y-1.5 border border-slate-100">
                    <div className="flex justify-between items-center text-slate-700">
                      <span className="text-slate-500 font-medium">Equipment Types:</span>
                      {eqTypes !== "-" ? (
                        <span className="font-extrabold text-blue-700 dark:text-blue-400 bg-blue-50/80 dark:bg-blue-950/40 px-2.5 py-0.5 rounded-lg border border-blue-200/80 dark:border-blue-800/60 inline-block max-w-[180px] truncate" title={eqTypes}>
                          {eqTypes}
                        </span>
                      ) : (
                        <span className="font-bold text-slate-400">-</span>
                      )}
                    </div>
                    <div className="flex justify-between items-center text-slate-700">
                      <span className="text-slate-500 font-medium">Schedule:</span>
                      <span className="font-bold text-slate-900">{usageDate} ({timeRange})</span>
                    </div>
                  </div>
                  <button
                    onClick={() => handleViewBorrowing(b)}
                    className="w-full py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl font-extrabold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer shadow-2xs"
                  >
                    <Eye size={15} />
                    <span>View Borrowing Details</span>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Pagination Footer */}
        {filteredBorrowings.length > 0 && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-6 py-4 bg-slate-50/80 border-t border-slate-100 text-xs font-semibold text-slate-600">
            <div>
              Showing <span className="font-extrabold text-slate-900">{startIndex + 1}</span> to{" "}
              <span className="font-extrabold text-slate-900">{Math.min(startIndex + ITEMS_PER_PAGE, filteredBorrowings.length)}</span> of{" "}
              <span className="font-extrabold text-slate-900">{filteredBorrowings.length}</span> equipment borrowings
            </div>

            <div className="flex items-center gap-2">
              <span className="text-slate-500 font-bold mr-2">
                Page {currentPage} of {totalPages}
              </span>
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                className="flex items-center gap-1 px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-all shadow-xs font-bold text-xs"
              >
                <ChevronLeft size={14} /> Previous
              </button>

              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                className="flex items-center gap-1 px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-all shadow-xs font-bold text-xs"
              >
                Next <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Detail Modal Sub-Component (Items 16, 17, 35) */}
      <Suspense fallback={null}>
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
        />
      </Suspense>

      {/* Completion Confirmation Dialog with Done Button */}
      <AlertModal
        open={completeSuccessModal.open}
        onClose={() => setCompleteSuccessModal({ open: false, title: "", message: "" })}
        variant="success"
        title={completeSuccessModal.title || "Successfully Completed"}
        message={completeSuccessModal.message}
        buttonLabel="Done"
        buttonClassName="mt-5 w-full py-2.5 min-h-[42px] bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-xs transition-colors cursor-pointer"
      />
    </div>
  );
}
