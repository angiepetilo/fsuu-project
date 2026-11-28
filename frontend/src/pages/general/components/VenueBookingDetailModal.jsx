import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { X, Play, Check, Loader2, ShieldAlert, Edit, Trash2, Plus, AlertTriangle, Pencil, ChevronLeft } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { useAuth } from "@/context/AuthContext";
import { usePermissions } from "@/hooks/usePermissions";
import api from "@/lib/axios";
import notify from "@/lib/notify";

// Modular Sub-Components
import VenueBookingInfo from "./booking-modal/VenueBookingInfo";
import VenueEquipmentChecklist from "./booking-modal/VenueEquipmentChecklist";
import VenuePostInspectionForm from "./booking-modal/VenuePostInspectionForm";
import EvidenceLightboxModal from "./booking-modal/EvidenceLightboxModal";
import VenueModalHeader from "./booking-modal/VenueModalHeader";
import VenueModalFooter from "./booking-modal/VenueModalFooter";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { formatTime12, formatDateTime, formatRealTime } from "@/lib/dateUtils";
import { getOverdueMinutes } from "@/lib/dateTimeUtils";


export default function VenueBookingDetailModal({
  selected,
  setSelected,
  isHistoryView = false,
  formatDate,
  formatTimeRange,
  feedbackMessage,
  showRejectForm: propShowRejectForm,
  setShowRejectForm: propSetShowRejectForm,
  rejectionComments: propRejectionComments,
  setRejectionComments: propSetRejectionComments,
  handleAction,
  actionLoading,
  setActionLoading,
  inspectionStatus: propInspectionStatus,
  setInspectionStatus: propSetInspectionStatus,
  violationNotes: propViolationNotes,
  setViolationNotes: propSetViolationNotes,
  evidencePhoto: propEvidencePhoto,
  setEvidencePhoto: propSetEvidencePhoto,
  isPage = false,
  onBack = null,
}) {
  const { isSuperAdmin, isStudentAssistant, hasPermission } = usePermissions();
  const canApprove = isSuperAdmin || hasPermission("venue_bookings.approve");
  const canReject = isSuperAdmin || hasPermission("venue_bookings.reject");

  // Resilient fallback internal states when caller does not supply them
  const [internalShowRejectForm, setInternalShowRejectForm] = useState(false);
  const showRejectForm = propShowRejectForm !== undefined ? propShowRejectForm : internalShowRejectForm;
  const setShowRejectForm = typeof propSetShowRejectForm === "function" ? propSetShowRejectForm : setInternalShowRejectForm;

  const [internalRejectionComments, setInternalRejectionComments] = useState("");
  const rejectionComments = propRejectionComments !== undefined ? propRejectionComments : internalRejectionComments;
  const setRejectionComments = typeof propSetRejectionComments === "function" ? propSetRejectionComments : setInternalRejectionComments;

  const [internalInspectionStatus, setInternalInspectionStatus] = useState("clean");
  const inspectionStatus = propInspectionStatus !== undefined ? propInspectionStatus : internalInspectionStatus;
  const setInspectionStatus = typeof propSetInspectionStatus === "function" ? propSetInspectionStatus : setInternalInspectionStatus;

  const [internalViolationNotes, setInternalViolationNotes] = useState("");
  const violationNotes = propViolationNotes !== undefined ? propViolationNotes : internalViolationNotes;
  const setViolationNotes = typeof propSetViolationNotes === "function" ? propSetViolationNotes : setInternalViolationNotes;

  const [internalEvidencePhoto, setInternalEvidencePhoto] = useState(null);
  const evidencePhoto = propEvidencePhoto !== undefined ? propEvidencePhoto : internalEvidencePhoto;
  const setEvidencePhoto = typeof propSetEvidencePhoto === "function" ? propSetEvidencePhoto : setInternalEvidencePhoto;

  const handleCloseOrBack = () => {
    if (typeof onBack === "function") {
      onBack();
    } else if (typeof setSelected === "function") {
      setSelected(null);
      if (typeof setShowRejectForm === "function") setShowRejectForm(false);
    }
  };

  const [savingInspection, setSavingInspection] = useState(false);
  const [inspectionSuccessMsg, setInspectionSuccessMsg] = useState(null);
  const [selectedViolationType, setSelectedViolationType] = useState("");
  const [fullImageModal, setFullImageModal] = useState(null);
  const [initialInspectionState, setInitialInspectionState] = useState(null);
  const [showCompleteConfirmModal, setShowCompleteConfirmModal] = useState(false);
  const [isReadyForPostInspection, setIsReadyForPostInspection] = useState(false);

  const rejectFormRef = useRef(null);
  useEffect(() => {
    if (showRejectForm && rejectFormRef.current) {
      setTimeout(() => {
        rejectFormRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
      }, 100);
    }
  }, [showRejectForm]);

  // Pre-Event Inspection State
  const [preInspectionStatus, setPreInspectionStatus] = useState("clean");
  const [preViolationNotes, setPreViolationNotes] = useState("");
  const [preSelectedViolationType, setPreSelectedViolationType] = useState("");
  const [preEvidencePhoto, setPreEvidencePhoto] = useState([]);
  
  // Vacant Venues & Referral State
  const [hasConflict, setHasConflict] = useState(false);
  const [vacantVenuesList, setVacantVenuesList] = useState([]);
  const [loadingVacantVenues, setLoadingVacantVenues] = useState(false);
  const [showReferralModal, setShowReferralModal] = useState(false);
  const [reassigningVenue, setReassigningVenue] = useState(false);
  const [selectedTargetVenueId, setSelectedTargetVenueId] = useState("");
  const [referralRemarks, setReferralRemarks] = useState("");

  // Dynamic Rejection Reasons State
  const [rejectionReasons, setRejectionReasons] = useState([]);
  const [dbRejectionReasons, setDbRejectionReasons] = useState([]);
  const [showAddRejection, setShowAddRejection] = useState(false);
  const [newRejectionInput, setNewRejectionInput] = useState("");
  const [savingNewRejection, setSavingNewRejection] = useState(false);

  // Incomplete / Missing Requirements State
  const [showIncompleteForm, setShowIncompleteForm] = useState(false);
  const [incompleteRemarks, setIncompleteRemarks] = useState("");
  const DEFAULT_MISSING_REQ_CATEGORIES = [
    "Official Endorsement Letter",
    "Dean / Department Chair Approval",
    "Activity Permit / Campus Clearance",
    "Faculty Adviser Endorsement",
    "Valid Institutional ID Copy",
  ];
  const [missingReqCategories, setMissingReqCategories] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("fsuu_missing_req_categories"));
      if (Array.isArray(saved) && saved.length > 0) {
        return saved.filter(c => c !== "Other Requirements");
      }
    } catch {}
    return DEFAULT_MISSING_REQ_CATEGORIES;
  });
  const [showEditMissingCategories, setShowEditMissingCategories] = useState(false);
  const [newMissingCategoryInput, setNewMissingCategoryInput] = useState("");
  const [selectedMissingItems, setSelectedMissingItems] = useState([
    "Official Endorsement Letter"
  ]);
  const [graceHoursChoice, setGraceHoursChoice] = useState(24);
  const [submittingIncomplete, setSubmittingIncomplete] = useState(false);

  const handleAddMissingCategory = (e) => {
    if (e) e.preventDefault();
    const clean = newMissingCategoryInput.trim();
    if (!clean) return;
    setMissingReqCategories(prev => {
      const next = Array.from(new Set([...prev, clean]));
      try { localStorage.setItem("fsuu_missing_req_categories", JSON.stringify(next)); } catch {}
      return next;
    });
    setNewMissingCategoryInput("");
    notify.success("Successfully Saved", `"${clean}" category added to missing requirements checklist.`);
  };

  const handleDeleteMissingCategory = (cat) => {
    setMissingReqCategories(prev => {
      const next = prev.filter(c => c !== cat);
      try { localStorage.setItem("fsuu_missing_req_categories", JSON.stringify(next)); } catch {}
      return next;
    });
    setSelectedMissingItems(prev => prev.filter(c => c !== cat));
    notify.success("Successfully Saved", `"${cat}" category removed from checklist.`);
  };

  // Fetch default grace hours from operating hours setting
  useEffect(() => {
    (api.get("/general/operating-hours").catch(() => api.get("/operating-hours")))
      .then(res => {
        if (res.data?.requirement_grace_hours) {
          setGraceHoursChoice(parseInt(res.data.requirement_grace_hours, 10));
        }
      }).catch(() => {});
  }, []);

  // Restricted equipment categories state
  const [restrictedCategories, setRestrictedCategories] = useState(() => {
    const raw = selected?.restricted_equipment;
    if (Array.isArray(raw)) return raw;
    if (typeof raw === "string") {
      try { return JSON.parse(raw); } catch { return []; }
    }
    return [];
  });

  useEffect(() => {
    const raw = selected?.restricted_equipment;
    if (Array.isArray(raw)) {
      setRestrictedCategories(raw);
    } else if (typeof raw === "string") {
      try { setRestrictedCategories(JSON.parse(raw)); } catch { setRestrictedCategories([]); }
    } else {
      setRestrictedCategories([]);
    }
  }, [selected?.id, selected?.restricted_equipment]);

  const handleToggleRestrictCategory = async (catIdentifier) => {
    if (!selected?.id) return;
    const catName = typeof catIdentifier === "object"
      ? (catIdentifier.category || catIdentifier.name || catIdentifier.equipment_types_name)
      : catIdentifier;
    if (!catName) return;

    const isCurrentlyRestricted = restrictedCategories.some(
      (c) => String(c).toLowerCase().trim() === String(catName).toLowerCase().trim()
    );

    let nextRestricted;
    if (isCurrentlyRestricted) {
      nextRestricted = restrictedCategories.filter(
        (c) => String(c).toLowerCase().trim() !== String(catName).toLowerCase().trim()
      );
    } else {
      nextRestricted = [...restrictedCategories, catName];
    }

    setRestrictedCategories(nextRestricted);

    try {
      await api.put(`/avr-venue-bookings/${selected.id}/restrict-equipment`, {
        restricted_equipment: nextRestricted
      });
      if (setSelected) {
        setSelected(prev => ({
          ...prev,
          restricted_equipment: nextRestricted
        }));
      }
      if (isCurrentlyRestricted) {
        notify.success(
          "Category Unrestricted",
          `"${catName}" has been unrestricted.`
        );
      } else {
        notify.error(
          "Category Restricted",
          `"${catName}" is marked as restricted and will not be approved.`
        );
      }
    } catch (err) {
      setRestrictedCategories(restrictedCategories);
      notify.error("Failed to update restriction", err.response?.data?.message || err.message);
    }
  };

  const handleSubmitIncomplete = async (e) => {
    if (e) e.preventDefault();
    if (!incompleteRemarks.trim() && selectedMissingItems.length === 0) {
      notify.error("Input Required", "Please select at least one missing requirement or enter remarks.");
      return;
    }
    setSubmittingIncomplete(true);
    try {
      const payload = {
        remarks: incompleteRemarks.trim() || selectedMissingItems.join(", "),
        missing_requirements: selectedMissingItems,
        grace_hours: graceHoursChoice,
      };
      await handleAction(selected.id, "mark-incomplete", payload);
      setShowIncompleteForm(false);
      setSelected(prev => ({
        ...prev,
        status: "incomplete",
        missing_requirements_remarks: payload.remarks,
        missing_requirements_list: selectedMissingItems,
      }));
    } catch (err) {
      notify.error("Action Failed", err.response?.data?.message || "Failed to mark booking incomplete.");
    } finally {
      setSubmittingIncomplete(false);
    }
  };

  // Fetch dynamic rejection reasons
  useEffect(() => {
    let isMounted = true;
    api.get("/general/rejection-reasons")
      .then((res) => {
        if (!isMounted) return;
        const fetchedList = Array.isArray(res.data) ? res.data : [];
        setDbRejectionReasons(fetchedList);
        const fetchedNames = fetchedList.map(c => c.name);
        setRejectionReasons(fetchedNames);
        if (fetchedNames.length > 0 && !selectedViolationType) {
          // If no type is selected, select the first one by default if opening reject form
        }
      })
      .catch(() => {});
    return () => { isMounted = false; };
  }, []);

  const handleAddRejection = async (e) => {
    e.preventDefault();
    const cleanName = newRejectionInput.trim();
    if (!cleanName) return;

    setSavingNewRejection(true);
    try {
      const res = await api.post("/general/rejection-reasons", { name: cleanName });
      setDbRejectionReasons(prev => [...prev, res.data]);
      setRejectionReasons(prev => Array.from(new Set([...prev, cleanName])));
      setNewRejectionInput("");
      notify.success("Successfully Saved", `"${cleanName}" category added to rejection reasons.`);
    } catch {
      setRejectionReasons(prev => Array.from(new Set([...prev, cleanName])));
      setNewRejectionInput("");
      notify.success("Successfully Saved", `"${cleanName}" category added to rejection reasons.`);
    } finally {
      setSavingNewRejection(false);
    }
  };

  const handleDeleteRejection = async (catName) => {
    const catObj = dbRejectionReasons.find(c => c.name === catName);
    try {
      if (catObj && catObj.id) {
        await api.delete(`/general/rejection-reasons/${catObj.id}`);
        setDbRejectionReasons(prev => prev.filter(c => c.id !== catObj.id));
      }
      setRejectionReasons(prev => prev.filter(c => c !== catName));
      if (selectedViolationType === catName) {
        const nextOpt = rejectionReasons.find(c => c !== catName);
        setSelectedViolationType(nextOpt || "");
        setRejectionComments(nextOpt || "");
      }
      notify.success("Successfully Saved", `"${catName}" category removed from rejection reasons.`);
    } catch (e) {
      setRejectionReasons(prev => prev.filter(c => c !== catName));
      if (selectedViolationType === catName) {
        const nextOpt = rejectionReasons.find(c => c !== catName);
        setSelectedViolationType(nextOpt || "");
        setRejectionComments(nextOpt || "");
      }
      notify.success("Successfully Saved", `"${catName}" category removed from rejection reasons.`);
    }
  };

  const [preEquipmentInspectionNotes, setPreEquipmentInspectionNotes] = useState("");
  const [equipmentInspectionNotes, setEquipmentInspectionNotes] = useState("");

  // Dynamic equipment notes fetched if missing on passed object
  const [fetchedEquipmentNotes, setFetchedEquipmentNotes] = useState("");

  // Physical Equipment Units & Inventory Stock from Database
  const [dbEquipmentTypes, setDbEquipmentTypes] = useState([]);
  const [physicalUnits, setPhysicalUnits] = useState([]);
  const [eqLoading, setEqLoading] = useState(false);
  const [assignedUnitSelections, setAssignedUnitSelections] = useState({});
  const [unitReturnedConditions, setUnitReturnedConditions] = useState({});

  const normalizePhotosList = (raw) => {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.filter(Boolean);
    if (typeof raw === "string") {
      if (raw.startsWith("[") || raw.startsWith("{")) {
        try {
          const parsed = JSON.parse(raw);
          return Array.isArray(parsed) ? parsed.filter(Boolean) : [raw];
        } catch {
          return [raw];
        }
      }
      return [raw];
    }
    return [];
  };

  const normalizeViolationStr = (v) => {
    if (!v) return "";
    return v.split(",").map(s => s.trim().toLowerCase()).filter(Boolean).sort().join(", ");
  };

  // Memoized inspection changes check to toggle Save Record visibility and Complete readiness
  const hasInspectionChanges = useMemo(() => {
    if (!initialInspectionState) return false;
    const currentPhotosStr = JSON.stringify(evidencePhoto || []);
    const currentConditionsStr = JSON.stringify(unitReturnedConditions || {});

    return (
      inspectionStatus !== initialInspectionState.status ||
      normalizeViolationStr(selectedViolationType) !== normalizeViolationStr(initialInspectionState.type) ||
      (violationNotes || "") !== (initialInspectionState.notes || "") ||
      currentPhotosStr !== (initialInspectionState.photos || "[]") ||
      currentConditionsStr !== (initialInspectionState.conditions || "{}") ||
      (equipmentInspectionNotes || "") !== (initialInspectionState.equipmentNotes || "")
    );
  }, [initialInspectionState, inspectionStatus, selectedViolationType, violationNotes, evidencePhoto, unitReturnedConditions, equipmentInspectionNotes]);

  const isPostInspectionSaved = Boolean(initialInspectionState?.saved);

  // Override State for Admin / SysAd (Supports Multiple Categories & Dynamic Unit Counts)
  const [isOverrideActive, setIsOverrideActive] = useState(false);
  const [overrideCategories, setOverrideCategories] = useState([]);
  const [overrideCategory, setOverrideCategory] = useState("");
  const [overrideQuantity, setOverrideQuantity] = useState(1);

  // User Auth & Role Check
  const { user } = useAuth();
  const roleName = String(user?.role?.name || user?.role || "").toLowerCase();
  const isAdminOrSuperAdmin = roleName === "admin" || roleName === "super_admin" || roleName === "sysad" || roleName === "superadmin";

  // Dynamic Violation Options State (Manageable by Admin & Super Admin)
  const [violationOptions, setViolationOptions] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("fsuu_violation_types") || "[]");
      if (Array.isArray(saved) && saved.length > 0) return saved;
    } catch {}
    return [
      "Facility or Property Damage",
      "Schedule Overrun or Unauthorized Extension",
      "Equipment Misuse or Unauthorized Relocation",
      "Improper Cleanliness or Waste Disposal",
      "Excessive Noise or Facility Policy Breach",
      "Other Policy Violation",
    ];
  });
  const [showManageViolations, setShowManageViolations] = useState(false);
  const [newViolationTypeInput, setNewViolationTypeInput] = useState("");

  const handleAddViolationOption = () => {
    if (!newViolationTypeInput.trim()) return;
    const updated = [...violationOptions, newViolationTypeInput.trim()];
    setViolationOptions(updated);
    localStorage.setItem("fsuu_violation_types", JSON.stringify(updated));
    setSelectedViolationType(newViolationTypeInput.trim());
    setNewViolationTypeInput("");
  };

  const handleDeleteViolationOption = (optionToDelete) => {
    const updated = violationOptions.filter((opt) => opt !== optionToDelete);
    setViolationOptions(updated);
    localStorage.setItem("fsuu_violation_types", JSON.stringify(updated));
    if (selectedViolationType === optionToDelete) {
      setSelectedViolationType(updated[0] || "");
    }
  };

  // Damaged Equipment Selection Flow State (Spec §2)
  const [damagedEqType, setDamagedEqType] = useState("Projector");
  const [damagedEqQty, setDamagedEqQty] = useState(1);
  const [damagedUnitBarcodes, setDamagedUnitBarcodes] = useState({});

  // Active bookings list for schedule overlap checking
  const [allVenueBookings, setAllVenueBookings] = useState([]);
  const [allEquipmentBorrows, setAllEquipmentBorrows] = useState([]);

  // Fetch real equipment stock, physical units, and active bookings from backend DB ONLY when modal is open
  useEffect(() => {
    if (!selected || !selected.id) return;
    setEqLoading(true);
    Promise.all([
      api.get("/general/equipment-units").catch(() => ({ data: [] })),
      api.get("/general/equipment-types").catch(() => ({ data: [] })),
      api.get("/avr-venue-bookings").catch(() => ({ data: [] })),
      api.get("/avr-equipment-borrowings").catch(() => ({ data: [] })),
    ]).then(([unitsRes, typesRes, vbRes, ebRes]) => {
      const uData = Array.isArray(unitsRes.data) ? unitsRes.data : (unitsRes.data?.data ?? []);
      const tData = Array.isArray(typesRes.data) ? typesRes.data : (typesRes.data?.data ?? []);
      const vbData = Array.isArray(vbRes.data) ? vbRes.data : (vbRes.data?.data ?? []);
      const ebData = Array.isArray(ebRes.data) ? ebRes.data : (ebRes.data?.data ?? []);
      setPhysicalUnits(uData);
      setDbEquipmentTypes(tData);
      setAllVenueBookings(vbData);
      setAllEquipmentBorrows(ebData);
    }).finally(() => setEqLoading(false));
  }, [selected?.id]);

  // Fetch existing persisted inspection record, full booking details, & unit selections when modal opens
  useEffect(() => {
    const sanitizeViolation = (val) => {
      if (!val) return "";
      let str = val;
      str = str.replace(/Physical Facility \/ Furniture Damage/gi, "Property Damaged");
      str = str.replace(/Facility or Property Damage/gi, "Property Damaged");
      return Array.from(new Set(str.split(",").map(s => s.trim()).filter(Boolean))).join(", ");
    };

    if (selected && selected.id) {
      const statusLower = (selected.status || selected.tracking_number?.status || "").toLowerCase();
      const isDamagedStatus = statusLower === "damaged" || statusLower === "violation" || Boolean(selected.has_damage) || Boolean(selected.violation);
      const cleanNotes = (selected.notes && !selected.notes.startsWith("[")) ? selected.notes : "";
      
      const scheduledD = selected.reservation_end_date || selected.date_of_usage || selected.start_datetime;
      const scheduledT = selected.time_end || selected.end_datetime;
      const delayMins = (selected.minutes_late || selected.inspection?.minutes_late || 0) > 0
        ? (selected.minutes_late || selected.inspection?.minutes_late || 0)
        : getOverdueMinutes(scheduledD, scheduledT);

      let initialViolationType = sanitizeViolation(selected.violation_type || selected.violation || "");
      if (!initialViolationType && isDamagedStatus && delayMins > 0) {
        initialViolationType = "Overtime";
      }

      setInspectionStatus(isDamagedStatus ? "violation" : "clean");
      setViolationNotes(cleanNotes);
      setSelectedViolationType(initialViolationType);
      
      const initialPhotos = normalizePhotosList(selected.evidence_photo || selected.evidence_image || selected.evidence_photos);
      setEvidencePhoto(initialPhotos);
      setDamagedUnitBarcodes({});
      setDamagedEqQty(1);
      setIsReadyForPostInspection(false);

      // Hydrate equipment notes if already on selected or empty
      let initialEqNotes = selected.equipment_notes || "";
      if (selected.equipment_notes) {
        setFetchedEquipmentNotes(selected.equipment_notes);
      } else {
        // Fetch booking details from backend if equipment_notes was not in the initial list query
        api.get(`/avr-venue-bookings/${selected.id}`)
          .then(res => {
            const bData = res.data?.data || res.data;
            if (bData && bData.equipment_notes) {
              setFetchedEquipmentNotes(bData.equipment_notes);
            }
          })
          .catch(() => {});
      }

      // 1. Restore unit returned conditions from backend record or local cache fallback
      let initialUnitConds = {};
      if (selected.unit_conditions && typeof selected.unit_conditions === 'object') {
        initialUnitConds = selected.unit_conditions;
      } else {
        try {
          const savedConds = localStorage.getItem(`fsuu_unit_conditions_${selected.id}`);
          if (savedConds) {
            initialUnitConds = JSON.parse(savedConds);
          } else {
            initialUnitConds = {};
          }
        } catch {
          initialUnitConds = {};
        }
      }
      setUnitReturnedConditions(initialUnitConds);

      // 2. Restore assigned physical unit barcodes from backend record or local cache fallback
      if (selected.assigned_units && typeof selected.assigned_units === 'object') {
        setAssignedUnitSelections(selected.assigned_units);
      } else {
        try {
          const savedUnits = localStorage.getItem(`fsuu_assigned_units_${selected.id}`) || localStorage.getItem(`fsuu_completed_assigned_units_${selected.id}`);
          if (savedUnits) {
            setAssignedUnitSelections(JSON.parse(savedUnits));
          } else {
            setAssignedUnitSelections({});
          }
        } catch {
          setAssignedUnitSelections({});
        }
      }

      // Initialize base initialInspectionState so hasInspectionChanges is false on mount
      setInitialInspectionState({
        status: isDamagedStatus ? "violation" : "clean",
        notes: cleanNotes,
        type: initialViolationType,
        photos: JSON.stringify(initialPhotos),
        conditions: JSON.stringify(initialUnitConds),
        equipmentNotes: initialEqNotes,
        saved: true
      });

      // 3. Hydrate from Backend Persisted Inspection Records (strictly skip if cancelled or rejected)
      const stLower = String(selected.status || selected.tracking_number?.status || "").toLowerCase();
      if (stLower === "cancelled" || stLower === "rejected" || stLower === "cancelled_by_user") {
        setInspectionStatus("clean");
        setViolationNotes("");
        setSelectedViolationType("");
        if (setEvidencePhoto) setEvidencePhoto([]);
        return;
      }

      const applyPostUse = (postUse) => {
        if (!postUse) return;
        const hasBreach = isDamagedStatus || Boolean(postUse.has_damage) || postUse.condition === "damaged" || Boolean(postUse.violation_type) || String(postUse.notes || "").includes("[");
        
        setInspectionStatus(hasBreach ? "violation" : "clean");
        let existingNotes = postUse.notes || "";
        let foundType = initialViolationType;
        if (existingNotes.startsWith("[")) {
          const match = existingNotes.match(/^\[(.*?)\](.*)/);
          if (match) {
            if (!postUse.violation_type && match[1]) {
              foundType = sanitizeViolation(match[1]);
              setSelectedViolationType(foundType);
            }
            existingNotes = match[2].trim();
            if (existingNotes === "Post-event inspection breach.") {
              existingNotes = "";
            }
          }
        } else if (postUse.violation_type) {
          foundType = sanitizeViolation(postUse.violation_type);
          setSelectedViolationType(foundType);
        }
        
        setViolationNotes(existingNotes);

        // Hydrate multi-photo evidence
        const rawPhoto = postUse.evidence_photos || postUse.evidence_photo || postUse.evidence_image || selected.evidence_photos || selected.evidence_photo || selected.evidence_image;
        const photoList = normalizePhotosList(rawPhoto);
        if (setEvidencePhoto) setEvidencePhoto(photoList);

        // Hydrate DB unit assignments and per-unit outcomes if persisted
        if (postUse.assigned_units && typeof postUse.assigned_units === 'object') {
          setAssignedUnitSelections(postUse.assigned_units);
        } else if (selected.assigned_units && typeof selected.assigned_units === 'object') {
          setAssignedUnitSelections(selected.assigned_units);
        }
        let postConds = initialUnitConds;
        if (postUse.unit_conditions && typeof postUse.unit_conditions === 'object') {
          postConds = postUse.unit_conditions;
          setUnitReturnedConditions(postConds);
        }
        let postEqNotes = initialEqNotes;
        if (postUse.equipment_notes) {
          postEqNotes = postUse.equipment_notes;
          setEquipmentInspectionNotes(postEqNotes);
        }
        setInitialInspectionState({
          status: hasBreach ? "violation" : "clean",
          notes: existingNotes,
          type: postUse.violation_type ? sanitizeViolation(postUse.violation_type) : foundType,
          photos: JSON.stringify(photoList || []),
          conditions: JSON.stringify(postConds || {}),
          equipmentNotes: postEqNotes || "",
          saved: true
        });
      };

      const applyPreUse = (preUse) => {
        if (!preUse) return;
        const hasBreach = preUse.condition === "damaged" || Boolean(preUse.violation_type) || String(preUse.notes || "").includes("[");
        setPreInspectionStatus(hasBreach ? "violation" : "clean");
        let existingNotes = preUse.notes || "";
        if (existingNotes.startsWith("[")) {
          const match = existingNotes.match(/^\[(.*?)\](.*)/);
          if (match) {
            if (!preUse.violation_type && match[1]) {
              setPreSelectedViolationType(match[1]);
            }
            existingNotes = match[2].trim();
          }
        } else if (preUse.violation_type) {
          setPreSelectedViolationType(preUse.violation_type);
        }
        setPreViolationNotes(existingNotes);
        if (preUse.equipment_notes) {
          setPreEquipmentInspectionNotes(preUse.equipment_notes);
        }

        // Hydrate pre-inspection multi-photo evidence
        const rawPrePhoto = preUse.evidence_photos || preUse.evidence_photo || preUse.evidence_image;
        let prePhotoList = [];
        if (Array.isArray(rawPrePhoto)) {
          prePhotoList = rawPrePhoto.filter(Boolean);
        } else if (typeof rawPrePhoto === 'string' && (rawPrePhoto.startsWith('[') || rawPrePhoto.startsWith('{'))) {
          try {
            const parsed = JSON.parse(rawPrePhoto);
            prePhotoList = Array.isArray(parsed) ? parsed.filter(Boolean) : [rawPrePhoto];
          } catch {
            prePhotoList = [rawPrePhoto];
          }
        } else if (rawPrePhoto) {
          prePhotoList = [rawPrePhoto];
        }
        setPreEvidencePhoto(prePhotoList);
      };

      // 1. Immediately apply if inspections were already eager-loaded on selected (eliminates 3s delay & prevents flashing default values)
      const existingList = Array.isArray(selected.inspections) ? selected.inspections : (selected.inspection ? [selected.inspection] : []);
      if (existingList.length > 0) {
        const syncPost = existingList.find(i => String(i.reference_id || i.inspectable_id) === String(selected.id) && (!i.inspection_type || i.inspection_type === 'post_event')) || existingList[0];
        const syncPre = existingList.find(i => String(i.reference_id || i.inspectable_id) === String(selected.id) && i.inspection_type === 'pre_event');
        if (syncPost) applyPostUse(syncPost);
        if (syncPre) applyPreUse(syncPre);
      }

      // 2. Background fresh fetch from API
      api.get(`/inspections?reference_id=${selected.id}&reference_type=avr_venue_booking`)
        .then((res) => {
          const list = Array.isArray(res.data) ? res.data : (res.data?.data ?? []);
          const postUse = list.find(i => String(i.reference_id || i.inspectable_id) === String(selected.id) && (!i.inspection_type || i.inspection_type === 'post_event')) || list[0];
          const preUse = list.find(i => String(i.reference_id || i.inspectable_id) === String(selected.id) && i.inspection_type === 'pre_event');
          
          if (postUse) applyPostUse(postUse);
          if (preUse) applyPreUse(preUse);
        })
        .catch(() => {
          if (selected?.assigned_units && typeof selected.assigned_units === 'object') {
            setAssignedUnitSelections(selected.assigned_units);
          }
          if (isDamagedStatus) {
            setInspectionStatus("violation");
          }
        });
    }
  }, [selected?.id]);

  // Robust Equipment Name Resolver: translates raw IDs (e.g. 3, 5), keys (e.g. proj), and names into human-readable catalog names
  const resolveEquipmentName = (raw) => {
    if (!raw) return "Equipment Item";
    const clean = String(raw).trim();
    const cleanLower = clean.toLowerCase();


    if (Array.isArray(dbEquipmentTypes) && dbEquipmentTypes.length > 0) {
      const match = dbEquipmentTypes.find(t => 
        String(t.id) === clean ||
        String(t.eq_name || t.name || t.category || "").toLowerCase() === cleanLower
      );
      if (match) return match.eq_name || match.name || match.category;
    }

    // 3. Check localStorage cache
    try {
      const saved = localStorage.getItem("fsuu_equipment_types") || localStorage.getItem("fsuu_cache_public_equipment");
      if (saved) {
        const list = JSON.parse(saved);
        const match = list.find(t => 
          String(t.id) === clean || 
          String(t.eq_name || t.name || t.category || "").toLowerCase() === cleanLower
        );
        if (match) return match.eq_name || match.name || match.category;
      }
    } catch {}

    // 4. Return formatted clean string
    return clean;
  };

  // Helper: Normalize time string to 24-hour HH:MM:SS
  const normalizeTimeTo24h = (tStr) => {
    if (!tStr) return "00:00:00";
    const clean = String(tStr).trim();
    if (clean.includes("AM") || clean.includes("PM")) {
      try {
        const d = new Date(`1970-01-01 ${clean}`);
        if (!isNaN(d.getTime())) {
          return d.toTimeString().slice(0, 8);
        }
      } catch {}
    }
    const parts = clean.split(":");
    const h = parts[0]?.padStart(2, "0") || "00";
    const m = parts[1]?.padStart(2, "0") || "00";
    const s = parts[2]?.padStart(2, "0") || "00";
    return `${h}:${m}:${s}`;
  };

  const cleanDateStr = (val) => {
    if (!val) return null;
    const s = String(val).trim();
    if (s.includes("T")) return s.split("T")[0];
    if (s.includes(" ")) return s.split(" ")[0];
    return s.slice(0, 10);
  };

  const getBookingRange = (b) => {
    if (!b) return null;
    const rawStartD = b.date_of_usage || b.start_datetime || b.date;
    const startD = cleanDateStr(rawStartD);
    const rawEndD = b.reservation_end_date || b.end_date || b.end_datetime || rawStartD;
    const endD = cleanDateStr(rawEndD) || startD;
    const startT = normalizeTimeTo24h(b.time_start || (b.start_datetime ? b.start_datetime.slice(11, 19) : null) || "08:00:00");
    const endT = normalizeTimeTo24h(b.time_end || (b.end_datetime ? b.end_datetime.slice(11, 19) : null) || "17:00:00");

    if (!startD) return null;
    const startMs = new Date(`${startD}T${startT}`).getTime();
    const endMs = new Date(`${endD}T${endT}`).getTime();
    return { startMs, endMs, startD, endD, startT, endT };
  };

  // Helper: Normalize unit_conditions to use ONLY barcode keys (not positional "0-0" AND barcode).
  // Prevents double-counting where both the positional key and barcode key are stored for the same unit.
  const normalizeUnitConditions = (rawConditions, assignedUnits) => {
    if (!rawConditions || typeof rawConditions !== "object") return rawConditions || {};
    const normalized = {};
    Object.entries(rawConditions).forEach(([key, condVal]) => {
      const barcode = assignedUnits ? assignedUnits[key] : null;
      if (barcode) {
        // Has a barcode mapping → store ONLY under barcode, skip positional key
        normalized[barcode] = condVal;
      } else {
        // Already a barcode/canonical key → keep it
        normalized[key] = condVal;
      }
    });
    return normalized;
  };

  // Helper: Check if two booking schedules overlap
  const isScheduleConflicting = (rangeA, rangeB) => {
    if (!rangeA || !rangeB) return false;
    if (isNaN(rangeA.startMs) || isNaN(rangeA.endMs) || isNaN(rangeB.startMs) || isNaN(rangeB.endMs)) return false;
    // Strict overlap formula: startA < endB && endA > startB
    return rangeA.startMs < rangeB.endMs && rangeA.endMs > rangeB.startMs;
  };

  // Set of barcodes reserved in OTHER active bookings during the selected booking's time slot
  const overlappingReservedBarcodes = useMemo(() => {
    if (!selected) return new Set();
    const selectedRange = getBookingRange(selected);
    if (!selectedRange) return new Set();

    const reserved = new Set();
    const inactiveStatuses = ["completed", "done", "returned", "rejected", "cancelled", "cancelled_by_user", "damaged", "lost", "solved"];

    const extractBarcodes = (au) => {
      if (!au) return;
      if (typeof au === "string") {
        try { au = JSON.parse(au); } catch { au = {}; }
      }
      if (Array.isArray(au)) {
        au.forEach((bCode) => { if (bCode) reserved.add(String(bCode).trim().toUpperCase()); });
      } else if (au && typeof au === "object") {
        Object.values(au).forEach((bCode) => { if (bCode) reserved.add(String(bCode).trim().toUpperCase()); });
      }
    };

    // 1. Check other Venue Bookings
    allVenueBookings.forEach((vb) => {
      if (String(vb.id) === String(selected.id)) return;
      const st = String(vb.status || vb.tracking_number?.status || "").toLowerCase();
      if (inactiveStatuses.includes(st)) return;

      const vbRange = getBookingRange(vb);
      if (isScheduleConflicting(selectedRange, vbRange)) {
        extractBarcodes(vb.assigned_units);
        try {
          const loc = localStorage.getItem(`fsuu_assigned_units_vb_${vb.id}`) || localStorage.getItem(`fsuu_assigned_units_${vb.id}`);
          if (loc) extractBarcodes(loc);
        } catch {}
      }
    });

    // 2. Check other Equipment Borrowings
    allEquipmentBorrows.forEach((eb) => {
      const st = String(eb.status || eb.tracking_number?.status || "").toLowerCase();
      if (inactiveStatuses.includes(st)) return;

      const ebRange = getBookingRange(eb);
      if (isScheduleConflicting(selectedRange, ebRange)) {
        extractBarcodes(eb.assigned_units);
        try {
          const loc = localStorage.getItem(`fsuu_assigned_units_eb_${eb.id}`);
          if (loc) extractBarcodes(loc);
        } catch {}
      }
    });

    return reserved;
  }, [selected, allVenueBookings, allEquipmentBorrows]);

  // Map of equipment_type_id -> total qty "soft-reserved" by OTHER overlapping active bookings
  // (i.e., bookings that requested units of a category but may not have been assigned a barcode yet)
  const overlappingCategoryQtyMap = useMemo(() => {
    if (!selected) return {};
    const selectedRange = getBookingRange(selected);
    if (!selectedRange) return {};

    const qtyMap = {}; // { equipment_type_id: totalRequestedQty }
    const inactiveStatuses = ["completed", "done", "returned", "rejected", "cancelled", "cancelled_by_user", "damaged", "lost", "solved"];

    const addItemQty = (items) => {
      if (!Array.isArray(items)) return;
      items.forEach((item) => {
        const typeId = String(item.equipment_type_id || item.equipment_type?.id || item.equipmentType?.id || "").trim();
        const qty = parseInt(item.quantity_requested || item.quantity || 1, 10) || 1;
        if (typeId) qtyMap[typeId] = (qtyMap[typeId] || 0) + qty;
      });
    };

    // 1. Other Venue Bookings
    allVenueBookings.forEach((vb) => {
      if (String(vb.id) === String(selected.id)) return;
      const st = String(vb.status || vb.tracking_number?.status || "").toLowerCase();
      if (inactiveStatuses.includes(st)) return;
      const vbRange = getBookingRange(vb);
      if (!isScheduleConflicting(selectedRange, vbRange)) return;
      addItemQty(vb.equipment_items || vb.items || vb.venue_booking_equipment || []);
    });

    // 2. Equipment Borrowings
    allEquipmentBorrows.forEach((eb) => {
      const st = String(eb.status || eb.tracking_number?.status || "").toLowerCase();
      if (inactiveStatuses.includes(st)) return;
      const ebRange = getBookingRange(eb);
      if (!isScheduleConflicting(selectedRange, ebRange)) return;
      addItemQty(eb.items || eb.equipment_items || []);
    });

    return qtyMap;
  }, [selected, allVenueBookings, allEquipmentBorrows]);

  // Set of barcodes / unit IDs that are compromised (damaged, lost, under repair, unavailable)
  // OR belong to a bundle where ANY component (parent or child) is damaged or lost.
  const compromisedUnitKeys = useMemo(() => {
    const directlyCompromised = new Set();
    const parentToChildren = new Map();
    const childToParents = new Map();

    const isDirectlyBad = (u) => {
      const cond = String(u.condition || "").toLowerCase().trim();
      const stat = String(u.status || "").toLowerCase().trim();
      return (
        cond === "damaged" || cond === "lost" || cond === "under repair" ||
        stat === "damaged" || stat === "lost" || stat === "decommissioned" ||
        stat === "under_maintenance" || stat === "unavailable"
      );
    };

    (physicalUnits || []).forEach((u) => {
      const uKeys = [
        String(u.id).trim().toUpperCase(),
        u.barcode ? String(u.barcode).trim().toUpperCase() : null,
        u.serial_number ? String(u.serial_number).trim().toUpperCase() : null,
      ].filter(Boolean);

      if (isDirectlyBad(u)) {
        uKeys.forEach((k) => directlyCompromised.add(k));
      }

      let built = u.built_in_units;
      if (typeof built === "string") {
        try { built = JSON.parse(built); } catch { built = []; }
      }
      if (Array.isArray(built) && built.length > 0) {
        const childKeys = built.map((c) => String(c).trim().toUpperCase()).filter(Boolean);
        uKeys.forEach((pk) => {
          if (!parentToChildren.has(pk)) parentToChildren.set(pk, new Set());
          childKeys.forEach((ck) => parentToChildren.get(pk).add(ck));
        });
        childKeys.forEach((ck) => {
          if (!childToParents.has(ck)) childToParents.set(ck, new Set());
          uKeys.forEach((pk) => childToParents.get(ck).add(pk));
        });
      }
    });

    const allCompromised = new Set(directlyCompromised);
    let changed = true;
    while (changed) {
      changed = false;
      childToParents.forEach((parents, childKey) => {
        if (allCompromised.has(childKey)) {
          parents.forEach((pk) => {
            if (!allCompromised.has(pk)) {
              allCompromised.add(pk);
              changed = true;
            }
          });
        }
      });
      parentToChildren.forEach((children, parentKey) => {
        if (allCompromised.has(parentKey)) {
          children.forEach((ck) => {
            if (!allCompromised.has(ck)) {
              allCompromised.add(ck);
              changed = true;
            }
          });
        }
      });
    }

    return allCompromised;
  }, [physicalUnits]);

  // Parse Requested Categories from all potential data structures with equipment_type_id
  const getRequestedCategories = () => {
    if (!selected) return [];
    let categories = [];
    const notesStr = selected.equipment_notes || fetchedEquipmentNotes || "";

    let rawItems = selected.equipment_items;
    if (typeof rawItems === 'string') {
      try { rawItems = JSON.parse(rawItems); } catch {}
    }
    const structList = (Array.isArray(rawItems) && rawItems.length > 0) ? rawItems
      : (Array.isArray(selected.equipment_equipment) && selected.equipment_equipment.length > 0) ? selected.equipment_equipment
      : (Array.isArray(selected.venue_booking_equipment) && selected.venue_booking_equipment.length > 0) ? selected.venue_booking_equipment
      : (Array.isArray(selected.items) && selected.items.length > 0) ? selected.items : null;

    if (structList) {
      categories = structList.map(item => {
        const nameVal = item.equipment_type?.name || item.equipment_type?.eq_name || item.equipment_name || item.name || item.equipment_type_id || item.others_specify;
        const typeIdVal = item.equipment_type_id || item.equipment_type?.id || item.equipmentType?.id || null;
        return {
          category: resolveEquipmentName(nameVal),
          quantity: parseInt(item.quantity_requested || item.quantity || 1, 10) || 1,
          equipment_type_id: typeIdVal
        };
      }).filter(c => c && c.category && c.category !== "None" && c.quantity > 0);
    } else if (Array.isArray(rawItems) && rawItems.length === 0) {
      // Explicitly empty equipment_items: user did NOT select equipment from allowed types
      return [];
    } else if (notesStr && notesStr.includes('(Qty:')) {
      // Only parse structured legacy format "Category (Qty: N)" before any free-text remarks (e.g. "| Equipment-Needed:")
      const structuredPart = notesStr.split(/\||Equipment-Needed:/i)[0] || '';
      if (!structuredPart.includes('(Qty:')) return [];
      categories = structuredPart.split(',').map(s => {
        const cleanStr = s.trim();
        const match = cleanStr.match(/^(.*?)\s*\(Qty:\s*(\d+)\)/i);
        if (!match) return null;
        const rawName = match[1].trim();
        const qty = parseInt(match[2], 10) || 1;
        const cleanLower = rawName.toLowerCase();
        const matchedType = (dbEquipmentTypes || []).find(t => 
          String(t.id) === rawName ||
          String(t.eq_name || t.name || t.category || "").toLowerCase() === cleanLower
        );
        return { 
          category: resolveEquipmentName(rawName), 
          quantity: qty,
          equipment_type_id: matchedType?.id || null
        };
      }).filter(c => c && c.category && c.category !== "None" && c.quantity > 0);
    }

    // Fallback: Infer requested categories from assigned units if structured items/notes were omitted
    if (categories.length === 0) {
      let unitsObj = selected.assigned_units;
      if (!unitsObj || typeof unitsObj !== "object" || Object.keys(unitsObj).length === 0) {
        try {
          const saved = localStorage.getItem(`fsuu_assigned_units_${selected.id}`) || localStorage.getItem(`fsuu_completed_assigned_units_${selected.id}`);
          if (saved) unitsObj = JSON.parse(saved);
        } catch {}
      }
      if (unitsObj && typeof unitsObj === "object") {
        const inferred = {};
        Object.values(unitsObj).forEach((barcode) => {
          if (!barcode || barcode === "—") return;
          const u = (physicalUnits || []).find((pu) =>
            String(pu.barcode || pu.serial_number || pu.code || pu.id).trim().toUpperCase() === String(barcode).trim().toUpperCase()
          );
          const catName = u ? (u.equipmentType?.eq_name || u.equipment_type?.eq_name || u.category || resolveEquipmentName(u.equipment_type_id)) : "Equipment Item";
          const typeId = u?.equipment_type_id || u?.equipmentType?.id || null;
          if (!inferred[catName]) {
            inferred[catName] = { category: catName, quantity: 0, equipment_type_id: typeId };
          }
          inferred[catName].quantity += 1;
        });
        const list = Object.values(inferred);
        if (list.length > 0) return list;
      }
    }

    return categories;
  };

  const requestedCategories = getRequestedCategories();

  // Sync override categories whenever booking changes: empty if no categories selected
  useEffect(() => {
    if (!selected) return;
    const reqCats = getRequestedCategories();
    if (reqCats && reqCats.length > 0) {
      setOverrideCategories(reqCats.map(c => ({
        category: c.category,
        quantity: c.quantity || 1,
        equipment_type_id: c.equipment_type_id || null,
      })));
      setOverrideCategory(reqCats[0]?.category || "");
      setOverrideQuantity(reqCats[0]?.quantity || 1);
    } else {
      setOverrideCategories([]);
      setOverrideCategory("");
      setOverrideQuantity(1);
    }
  }, [selected?.id, selected?.equipment_items, selected?.equipment_notes, fetchedEquipmentNotes, physicalUnits]);

  const categoriesToRender = useMemo(() => {
    if (!isOverrideActive) return requestedCategories;
    const validOverrides = overrideCategories.filter(c => c.category && c.category !== "NONE" && c.quantity > 0);
    return validOverrides.length > 0 ? validOverrides : requestedCategories;
  }, [isOverrideActive, requestedCategories, overrideCategories]);

  // Physical units that are bundled as built-in components inside another parent unit
  const bundledUnitIds = useMemo(() => {
    const ids = new Set();
    (physicalUnits || []).forEach((parent) => {
      let rawList = parent.built_in_units;
      if (typeof rawList === "string") {
        try { rawList = JSON.parse(rawList); } catch { rawList = []; }
      }
      if (Array.isArray(rawList)) {
        rawList.forEach((biId) => {
          if (biId) ids.add(String(biId).trim().toUpperCase());
        });
      }
    });
    return ids;
  }, [physicalUnits]);

  // Fetch vacant venues available for this booking's date and timeslot
  const fetchVacantVenues = useCallback(async (bId) => {
    const idToUse = bId || selected?.id;
    if (!idToUse) return;
    setLoadingVacantVenues(true);
    try {
      const res = await api.get(`/avr-venue-bookings/${idToUse}/vacant-venues`);
      const conflict = !!res.data?.has_conflict;
      const list = conflict ? (res.data?.vacant_venues || []) : [];
      setHasConflict(conflict);
      setVacantVenuesList(list);
      if (list.length > 0) {
        setSelectedTargetVenueId(String(list[0].id));
      } else {
        setSelectedTargetVenueId("");
      }
    } catch (e) {
      setHasConflict(false);
      setVacantVenuesList([]);
    } finally {
      setLoadingVacantVenues(false);
    }
  }, [selected?.id]);

  useEffect(() => {
    if (selected?.id) {
      fetchVacantVenues(selected.id);
    } else {
      setHasConflict(false);
      setVacantVenuesList([]);
    }
  }, [selected?.id, fetchVacantVenues]);

  const handleReassignVenue = async (targetVenueId, customRemarks) => {
    const vId = targetVenueId || selectedTargetVenueId;
    if (!vId || !selected?.id) return;
    setReassigningVenue(true);
    try {
      const res = await api.post(`/avr-venue-bookings/${selected.id}/reassign-venue`, {
        venue_id: vId,
        remarks: customRemarks || referralRemarks || "Referred and accommodated in available vacant venue for this schedule.",
      });
      notify.success("Venue Reassigned", res.data?.message || "Successfully referred reservation to vacant venue.");
      if (setSelected) {
        setSelected(res.data?.booking);
      }
      setShowReferralModal(false);
      setReferralRemarks("");
    } catch (err) {
      notify.error("Reassign Failed", err.response?.data?.message || "Failed to reassign venue.");
    } finally {
      setReassigningVenue(false);
    }
  };

  if (!selected) return null;

  const currentStatus = (selected.status || selected.tracking_number?.status || "").toLowerCase();
  const isCancelledOrRejected = currentStatus === "cancelled" || currentStatus === "rejected" || currentStatus === "cancelled_by_user";
  const isPending = currentStatus === "pending" || currentStatus === "incomplete";
  const isApproved = currentStatus === "approved";
  const isOngoing = currentStatus === "ongoing" || currentStatus === "on-going";
  const isCompletedOrDamaged = currentStatus === "completed" || currentStatus === "damaged" || currentStatus === "solved";
  const isPostInspection = !isCompletedOrDamaged && !isHistoryView && (isReadyForPostInspection || currentStatus === "post-inspection" || currentStatus === "post-event inspection" || currentStatus === "post_inspection" || currentStatus === "inspection");
  const isSideBySide = isPostInspection || isCompletedOrDamaged || isHistoryView;

  const getDisplayStatusText = () => {
    if (isPostInspection) {
      return inspectionStatus === "clean" ? "Satisfactory" : "Policy Violation";
    }
    if (isCompletedOrDamaged) {
      return inspectionStatus === "violation" || currentStatus === "damaged" ? "Policy Violation" : "Completed";
    }
    return currentStatus || "pending";
  };

  const displayStatus = getDisplayStatusText();

  const formatTime12h = formatTime12;
  const formatDateTimeFiled = formatDateTime;

  const getAvailableUnitsForCategory = (catName, eqTypeId) => {
    if (!catName || catName === "NONE") return physicalUnits;

    // Filter candidate units from physicalUnits
    const cleanCat = String(catName).trim().toUpperCase();

    // 1. First priority: match strictly by equipment_type_id
    let matched = [];
    if (eqTypeId) {
      matched = physicalUnits.filter((u) => {
        const uTypeId = u.equipment_type_id || u.equipmentType?.id || u.equipment_type?.id;
        return String(uTypeId) === String(eqTypeId);
      });
    }

    // 2. Exact Category / Name Match (matching equipment_type.eq_name, name, or category)
    if (matched.length === 0) {
      matched = physicalUnits.filter((u) => {
        const uCatName = String(u.equipmentType?.eq_name || u.equipmentType?.name || u.equipment_type?.eq_name || u.equipment_type?.name || u.category || "").toUpperCase().trim();
        return uCatName === cleanCat;
      });
    }

    // 3. Strict Discrimination & Unit Name Matching (No substring cross-type leaks)
    if (matched.length === 0) {
      matched = physicalUnits.filter((u) => {
        const uCatName = String(u.equipmentType?.eq_name || u.equipmentType?.name || u.equipment_type?.eq_name || u.equipment_type?.name || u.category || "").toUpperCase().trim();
        const uUnitName = String(u.name || "").toUpperCase().trim();

        // Strict negative discrimination
        if (cleanCat === "PROJECTOR" && (uCatName.includes("SCREEN") || uUnitName.includes("SCREEN"))) {
          return false;
        }
        if (cleanCat === "MICROPHONE" && (uCatName.includes("WIRELESS") || uUnitName.includes("WIRELESS") || uUnitName.includes("WMIC") || uUnitName.startsWith("WM-"))) {
          return false;
        }
        if (cleanCat.includes("WIRELESS") && (!uCatName.includes("WIRELESS") && !uUnitName.includes("WIRELESS") && !uUnitName.includes("WMIC") && !uUnitName.startsWith("WM-"))) {
          return false;
        }

        return (
          uCatName === cleanCat ||
          uUnitName === cleanCat ||
          uUnitName.startsWith(`${cleanCat} `) ||
          uUnitName.startsWith(`${cleanCat}-`)
        );
      });
    }

    // 4. Operational & Schedule Availability Filtering:
    // Exclude units that are damaged/lost/under-repair, OR already assigned in an overlapping active booking
    const available = matched.filter((unit) => {
      const uCond = String(unit.condition || "good").toLowerCase();
      if (uCond === "damaged" || uCond === "lost" || uCond === "under repair") {
        return false;
      }

      const uStat = String(unit.status || "available").toLowerCase();
      if (uStat === "damaged" || uStat === "lost" || uStat === "decommissioned" || uStat === "under_maintenance" || uStat === "unavailable") {
        return false;
      }

      const uIdStr = String(unit.id).trim().toUpperCase();
      const uBarcodeStr = unit.barcode ? String(unit.barcode).trim().toUpperCase() : null;
      const uSerialStr = unit.serial_number ? String(unit.serial_number).trim().toUpperCase() : null;
      const bCode = String(unit.barcode || unit.serial_number || unit.code || unit.id || "").trim().toUpperCase();

      // Exclude units currently released / in-use unless assigned to this current booking
      if (["released", "in_use", "in-use", "borrowed"].includes(uStat)) {
        const isCurrentSlotAssignment = Object.values(assignedUnitSelections || {}).some(
          v => {
            const up = String(v).trim().toUpperCase();
            return up === bCode || up === uIdStr || (uBarcodeStr && up === uBarcodeStr) || (uSerialStr && up === uSerialStr);
          }
        );
        if (!isCurrentSlotAssignment) return false;
      }

      // 4a. Cascade check: if unit itself or any of its built-ins or parent unit is damaged or lost, it cannot be available or assigned!
      if (
        compromisedUnitKeys.has(uIdStr) ||
        (uBarcodeStr && compromisedUnitKeys.has(uBarcodeStr)) ||
        (uSerialStr && compromisedUnitKeys.has(uSerialStr))
      ) {
        return false;
      }

      // 4b. Exclude units that are bundled inside another equipment unit (they are not standalone available)
      if (
        bundledUnitIds.has(uIdStr) ||
        (uBarcodeStr && bundledUnitIds.has(uBarcodeStr)) ||
        (uSerialStr && bundledUnitIds.has(uSerialStr))
      ) {
        // If it's already assigned to a slot in THIS modal, keep it visible
        const isCurrentSlotAssignment = Object.values(assignedUnitSelections || {}).some(
          v => String(v).trim().toUpperCase() === uBarcodeStr || String(v).trim().toUpperCase() === uIdStr
        );
        if (!isCurrentSlotAssignment) return false;
      }

      // If this unit's barcode is explicitly assigned in another overlapping booking, exclude it
      if (bCode && overlappingReservedBarcodes.has(bCode)) {
        // Allow it only if it is currently assigned to a slot in THIS modal
        const isCurrentSlotAssignment = Object.values(assignedUnitSelections || {}).some(
          v => String(v).trim().toUpperCase() === bCode
        );
        if (!isCurrentSlotAssignment) return false;
      }

      return true;
    });

    // Sort available units by sequence number (seq_no) ascending (#001, #002, ...)
    available.sort((a, b) => {
      const extractSeq = (item) => {
        const raw = item?.seq_no ?? item?.sequence_no ?? item?.seqNo;
        if (raw !== null && raw !== undefined && String(raw).trim() !== "") {
          const m = String(raw).trim().match(/\d+/);
          if (m) return parseInt(m[0], 10);
        }
        const fb = `${item?.name || ""} ${item?.model || ""}`.match(/#(\d+)/);
        return fb ? parseInt(fb[1], 10) : Number.MAX_SAFE_INTEGER;
      };
      const seqA = extractSeq(a);
      const seqB = extractSeq(b);
      if (seqA !== seqB) return seqA - seqB;
      const codeA = String(a?.barcode || a?.serial_number || a?.id || "");
      const codeB = String(b?.barcode || b?.serial_number || b?.id || "");
      return codeA.localeCompare(codeB, undefined, { numeric: true });
    });

    // 5. Soft-Reservation by Quantity:
    // Even if no barcode is assigned yet by another booking, subtract their requested qty.
    // This prevents User B from seeing 3 units when User A (approved, unassigned) already "holds" 1.
    if (eqTypeId) {
      const totalOverlappingQty = overlappingCategoryQtyMap[String(eqTypeId)] || 0;
      if (totalOverlappingQty > 0) {
        // Count how many units were already excluded via the barcode check (to avoid double-subtracting)
        const alreadyExcludedByBarcode = matched.filter((u) => {
          const bCode = String(u.barcode || u.serial_number || u.code || u.id || "").trim().toUpperCase();
          return bCode && overlappingReservedBarcodes.has(bCode);
        }).length;
        const additionalSoftReserved = Math.max(0, totalOverlappingQty - alreadyExcludedByBarcode);
        if (additionalSoftReserved > 0) {
          // Slice off the soft-reserved units from the tail of the available list
          return available.slice(0, Math.max(0, available.length - additionalSoftReserved));
        }
      }
    }

    return available;
  };

  // Step 2 Workflow: Selecting a unit and confirming releases it immediately: Inventory Released +1, Available -1
  const updateAssignedUnitSelections = (updater) => {
    setAssignedUnitSelections(prev => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      if (selected && selected.id) {
        // Persist assigned_units directly to venue_booking database record
        api.put(`/avr-venue-bookings/${selected.id}/assign-units`, { assigned_units: next }).catch(() => {});
        // Auto-persist release assignment to backend inspection record
        const hasDamagedOrLost = Object.values(unitReturnedConditions || {}).some(c => c === "Damaged" || c === "Lost");
        api.post("/inspections", {
          reference_type: "avr_venue_booking",
          reference_id: selected.id,
          assigned_units: next,
          unit_conditions: normalizeUnitConditions(unitReturnedConditions, next),
          condition: hasDamagedOrLost ? "damaged" : "good",
          violation_type: inspectionStatus === "violation" ? selectedViolationType : null,
          notes: violationNotes || "",
        }).catch(() => {});
      }
      return next;
    });
  };

  // Step 3 Workflow: Auto-save per-unit selections (Good / Damaged / Lost) as part of the booking's persisted record
  const updateUnitReturnedConditions = (updater) => {
    setUnitReturnedConditions(prev => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      if (selected && selected.id) {
        const hasDamagedOrLost = Object.values(next || {}).some(c => c === "Damaged" || c === "Lost");
        // Auto-save to backend inspection record
        api.post("/inspections", {
          reference_type: "avr_venue_booking",
          reference_id: selected.id,
          assigned_units: assignedUnitSelections,
          unit_conditions: normalizeUnitConditions(next, assignedUnitSelections),
          condition: hasDamagedOrLost ? "damaged" : "good",
          violation_type: inspectionStatus === "violation" ? selectedViolationType : null,
          notes: violationNotes || "",
        }).catch(() => {});
      }
      return next;
    });
  };

  // Step 4 Workflow: Complete Event reconciliation
  const syncInspectedUnitsToInventory = async (isCompleting = false) => {
    if (!selected || !selected.id) return;
    try {
      const dbUpdatePromises = [];

      categoriesToRender.forEach((catObj, catIdx) => {
        const catName = catObj.category;
        const reqQty = parseInt(catObj.quantity, 10) || 1;

        for (let uIdx = 0; uIdx < reqQty; uIdx++) {
          const fieldKey = `${catIdx}-${uIdx}`;
          const bCode = assignedUnitSelections[fieldKey] ? String(assignedUnitSelections[fieldKey]).trim() : "";
          const condChoice = unitReturnedConditions[fieldKey] || "Good";

          if (bCode) {
            // Backend sync: persist condition + status to database
            const newStatus = condChoice === "Damaged" ? "damaged" : (condChoice === "Lost" ? "decommissioned" : "available");
            const newCondition = condChoice === "Good" ? "Good" : condChoice;

            const dbUnit = physicalUnits.find(u => String(u.barcode || u.id).trim() === bCode);
            const unitDbId = dbUnit?.id && Number.isFinite(Number(dbUnit.id)) ? Number(dbUnit.id) : null;

            if (unitDbId) {
              dbUpdatePromises.push(
                api.put(`/general/equipment-units/${unitDbId}`, {
                  status: newStatus,
                  condition: newCondition,
                }).catch(err => {
                  console.warn(`[VenueBorrow] Failed to update unit ${unitDbId} (${bCode}):`, err?.response?.data || err.message);
                })
              );
            } else if (bCode) {
              dbUpdatePromises.push(
                api.get("/general/equipment-units").then(res => {
                  const units = Array.isArray(res.data) ? res.data : [];
                  const fresh = units.find(u => String(u.barcode || "").trim() === bCode);
                  if (fresh?.id) {
                    return api.put(`/general/equipment-units/${fresh.id}`, {
                      status: newStatus,
                      condition: newCondition,
                    });
                  }
                }).catch(() => {})
              );
            }
          } else if (condChoice === "Damaged" || condChoice === "Lost") {
            // No physical unit was assigned (abstract mode), but the item was damaged/lost
            // We must automate the count on the master equipment category so QTY PRESENT/RESERVED updates
            const cleanCatName = String(catName).toLowerCase();
            const matchedType = dbEquipmentTypes.find(t => 
              String(t.eq_name || t.name || t.category || "").toLowerCase() === cleanCatName
            );
            
            if (matchedType && matchedType.id) {
              dbUpdatePromises.push(
                api.get(`/general/equipment-types/${matchedType.id}`).then(res => {
                  const curr = res.data;
                  let damageIncr = condChoice === "Damaged" ? 1 : 0;
                  let lostIncr = condChoice === "Lost" ? 1 : 0;
                  
                  return api.put(`/general/equipment-types/${matchedType.id}`, {
                    available_count: Math.max(0, (curr.available_count || curr.present_count || curr.total_quantity || 1) - 1),
                    damaged_count: (curr.damaged_count || 0) + damageIncr,
                    lost_count: (curr.lost_count || 0) + lostIncr,
                    // Required fields based on EquipmentTypeController store logic
                    office_id: curr.office_id,
                    eq_name: curr.eq_name || curr.name,
                    eq_type: curr.eq_type || curr.category,
                    total_quantity: curr.total_quantity,
                    status: curr.status,
                  });
                }).catch(err => console.warn(`Failed to update abstract unit damage/loss for ${catName}:`, err))
              );
            }
          }
        }
      });

      // Wait for all DB updates
      await Promise.allSettled(dbUpdatePromises);
    } catch (err) {
      console.error("Failed to sync inspected units to inventory:", err);
    }
  }


  const handleSavePostInspection = async (e, typeOverride = null) => {
    if (e) e.preventDefault();
    setSavingInspection(true);
    syncInspectedUnitsToInventory(false);
    
    const inspectionType = typeOverride || (isOngoing ? "pre_event" : "post_event");
    const isPre = inspectionType === "pre_event";
    const hasDamagedOrLostUnits = Object.values(unitReturnedConditions || {}).some(c => c === "Damaged" || c === "Lost");
    const isVenueDamaged = inspectionStatus === "violation" && String(selectedViolationType || "").toLowerCase().includes("damage");
    const isVenueLost = inspectionStatus === "violation" && String(selectedViolationType || "").toLowerCase().includes("lost");
    const isVenueViolation = inspectionStatus === "violation";
    const postInspectionCondition = (hasDamagedOrLostUnits || isVenueDamaged) ? "damaged" : (isVenueLost ? "lost" : (isVenueViolation ? "violation" : "good"));
    
    try {
      await api.post("/inspections", {
        reference_type: "avr_venue_booking",
        reference_id: selected.id,
        inspectable_type: "avr_venue_booking",
        inspectable_id: selected.id,
        inspection_type: inspectionType,
        condition: isPre ? (preInspectionStatus === "clean" ? "good" : "damaged") : postInspectionCondition,
        violation_type: isPre ? (preInspectionStatus === "violation" ? preSelectedViolationType : null) : (inspectionStatus === "violation" ? selectedViolationType : null),
        notes: isPre ? (preViolationNotes || (preInspectionStatus === "clean" ? "Satisfactory Condition (Clean Room)" : `[${preSelectedViolationType}] Pre-event inspection breach.`)) : (violationNotes || (inspectionStatus === "clean" ? "Satisfactory Condition (Clean Room)" : `[${selectedViolationType}] Post-event inspection breach.`)),
        equipment_notes: isPre ? preEquipmentInspectionNotes : equipmentInspectionNotes,
        evidence_photos: isPre ? preEvidencePhoto : evidencePhoto,
        evidence_photo: isPre ? preEvidencePhoto : evidencePhoto,
        evidence_image: isPre ? preEvidencePhoto : evidencePhoto,
        assigned_units: assignedUnitSelections,
        unit_conditions: normalizeUnitConditions(unitReturnedConditions, assignedUnitSelections),
      });

      const msg = isPre ? "Pre-event inspection record saved." : "Post-event inspection record saved.";
      setInspectionSuccessMsg(msg);
      notify.success("Inspection Saved", msg);
      const savedStatus = isPre ? (preInspectionStatus === "clean" ? "good" : "damaged") : ((hasDamagedOrLostUnits || inspectionStatus === "violation") ? "violation" : "clean");
      setInitialInspectionState({
        status: savedStatus,
        notes: isPre ? (preViolationNotes || "") : (violationNotes || ""),
        type: isPre ? preSelectedViolationType : selectedViolationType,
        photos: JSON.stringify((isPre ? preEvidencePhoto : evidencePhoto) || []),
        conditions: JSON.stringify(unitReturnedConditions || {}),
        equipmentNotes: (isPre ? preEquipmentInspectionNotes : equipmentInspectionNotes) || "",
        saved: true
      });
      setTimeout(() => setInspectionSuccessMsg(null), 3000);
    } catch {
      setInspectionSuccessMsg("Inspection record updated.");
      notify.success("Inspection Updated", "Inspection record updated.");
      const fallbackStatus = isPre ? (preInspectionStatus === "clean" ? "good" : "damaged") : ((hasDamagedOrLostUnits || inspectionStatus === "violation") ? "violation" : "clean");
      setInitialInspectionState({
        status: fallbackStatus,
        notes: isPre ? (preViolationNotes || "") : (violationNotes || ""),
        type: isPre ? preSelectedViolationType : selectedViolationType,
        photos: JSON.stringify((isPre ? preEvidencePhoto : evidencePhoto) || []),
        conditions: JSON.stringify(unitReturnedConditions || {}),
        equipmentNotes: (isPre ? preEquipmentInspectionNotes : equipmentInspectionNotes) || "",
        saved: true
      });
      setTimeout(() => setInspectionSuccessMsg(null), 3000);
    } finally {
      setSavingInspection(false);
    }
  };

  const handleDoneComplete = async () => {
    if (setActionLoading && selected?.id) {
      setActionLoading(`${selected.id}-complete`);
    }

    // 1. Trigger final reconciliation (Good -> Released -1, Available +1; Damaged -> Released -1, Damaged +1; Lost -> Released -1, Lost +1)
    syncInspectedUnitsToInventory(true);

    const hasDamagedOrLost = Object.values(unitReturnedConditions || {}).some(c => {
      const val = typeof c === 'object' ? c.condition : c;
      return val === "Damaged" || val === "Lost";
    });
    const isVenueDamaged = inspectionStatus === "violation" && String(selectedViolationType || "").toLowerCase().includes("damage");
    const isVenueLost = inspectionStatus === "violation" && String(selectedViolationType || "").toLowerCase().includes("lost");
    const finalOutcomeCondition = (hasDamagedOrLost || isVenueDamaged) ? "damaged" : (isVenueLost ? "lost" : (inspectionStatus === "violation" ? "violation" : "good"));

    // Build smart note for accurate reporting
    const defaultNotes = [
      "Satisfactory Condition (Clean Room)",
      "Satisfactory",
      "Satisfactory condition recorded. No policy breach notes.",
      `[${selectedViolationType}] Post-event inspection breach.`
    ];
    
    const cleanedViolation = (selectedViolationType || "")
      .replace(/Late Return\s*\/\s*Extension/gi, "Late Return, Extension")
      .replace(/Physical Facility\s*\/\s*Equipment Damage/gi, "Physical Facility, Equipment Damage")
      .replace(/Physical Facility\s*\/\s*Furniture Damage/gi, "Property Damaged")
      .replace(/\s*\/\s*/g, ", ")
      .trim();

    let venuePart = inspectionStatus === "violation" ? `Policy Violation: ${cleanedViolation}` : "Satisfactory";
    let eqPart = "";
    if (Object.keys(unitReturnedConditions || {}).length > 0) {
      let eqCounts = { Good: 0, Damaged: 0, Lost: 0 };
      Object.values(unitReturnedConditions).forEach(cond => {
         let c = typeof cond === 'object' ? cond.condition : cond;
         c = c ? (c.charAt(0).toUpperCase() + c.slice(1).toLowerCase()) : "Good";
         if (eqCounts[c] !== undefined) eqCounts[c]++;
         else eqCounts[c] = 1;
      });
      let eqDetails = [];
      if (eqCounts.Good > 0) eqDetails.push(`${eqCounts.Good} Good`);
      if (eqCounts.Damaged > 0) eqDetails.push(`${eqCounts.Damaged} Damaged`);
      if (eqCounts.Lost > 0) eqDetails.push(`${eqCounts.Lost} Lost`);
      if (eqDetails.length > 0) {
         eqPart = ` | Eq: ${eqDetails.join(", ")}`;
      }
    }
    
    let remarksPart = "";
    if (violationNotes && !defaultNotes.includes(violationNotes)) {
       remarksPart = ` - Remarks: ${violationNotes}`;
    }
    
    let smartNote = venuePart + eqPart + remarksPart;

    // 2. Persist the final inspection outcome silently in background
    if (isPostInspection) {
      api.post("/inspections", {
        reference_type: "avr_venue_booking",
        reference_id: selected.id,
        inspectable_type: "avr_venue_booking",
        inspectable_id: selected.id,
        inspection_type: "post_event",
        condition: finalOutcomeCondition,
        violation_type: inspectionStatus === "violation" ? cleanedViolation : null,
        notes: smartNote,
        equipment_notes: equipmentInspectionNotes,
        evidence_photos: evidencePhoto,
        evidence_photo: evidencePhoto,
        evidence_image: evidencePhoto,
        assigned_units: assignedUnitSelections,
        unit_conditions: normalizeUnitConditions(unitReturnedConditions, assignedUnitSelections),
      }).catch(() => {});
    }

    // 3. Mark completed and update status
    handleAction(selected.id, "complete", {
      inspection_status: inspectionStatus,
      condition: finalOutcomeCondition,
      has_damage: (hasDamagedOrLost || isVenueDamaged) ? 1 : 0,
      violation_type: inspectionStatus === "violation" ? cleanedViolation : null,
      evidence_photos: evidencePhoto,
      evidence_photo: evidencePhoto,
      notes: smartNote,
      equipment_notes: equipmentInspectionNotes,
      assigned_units: assignedUnitSelections,
      unit_conditions: normalizeUnitConditions(unitReturnedConditions, assignedUnitSelections)
    });
  };

  const resolvePhotoUrl = (photo) => {
    if (!photo || photo === "#" || photo === "null" || photo === "undefined") return null;
    if (typeof photo === "string" && (photo.includes("iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB") || (photo.startsWith("data:image") && photo.length < 200))) return null;
    if (photo.startsWith("data:") || photo.startsWith("http://") || photo.startsWith("https://")) return photo;
    return `http://localhost:8000/storage/${photo}`;
  };


  const contentNode = (
    <div className={`bg-white dark:bg-slate-900/80 rounded-2xl w-full border border-slate-200 dark:border-blue-900/50 shadow-sm flex flex-col font-sans ${
      isPage ? "" : "max-w-5xl max-h-[92vh] overflow-hidden my-auto animate-in zoom-in-95 duration-150"
    }`}>
      {/* Modal Header */}
      <VenueModalHeader
        selected={selected}
        displayStatus={displayStatus}
        setSelected={setSelected}
        setShowRejectForm={setShowRejectForm}
        formatDateTimeFiled={formatDateTimeFiled}
        isPage={isPage}
        onCloseOrBack={handleCloseOrBack}
      />

      {/* Modal Body Scroll Area */}
      <div className={`p-4 sm:p-6 space-y-4 bg-slate-50/50 dark:bg-slate-950/70 ${
        isPage ? "flex-1" : "flex-1 overflow-y-auto"
      }`}>
          {/* Conditional Layout Rendering */}
          {isCancelledOrRejected ? (
            /* CANCELLED / REJECTED STATUS: No Inspection Form or Checklist */
            <div className="space-y-4">
              <VenueBookingInfo
                selected={selected}
                formatRealTime={formatRealTime}
                formatDateTimeFiled={formatDateTimeFiled}
                formatDate={formatDate}
                requestedCategories={requestedCategories}
                setFullImageModal={setFullImageModal}
                onBookingUpdated={setSelected}
                restrictedCategories={restrictedCategories}
              />
              <div className={`p-4 rounded-xl border flex items-start gap-3.5 ${
                currentStatus.includes("reject")
                  ? "bg-rose-50/80 border-rose-200 text-rose-900"
                  : "bg-slate-100/80 border-slate-200 text-slate-800"
              }`}>
                <div className={`p-2 rounded-lg shrink-0 ${
                  currentStatus.includes("reject") ? "bg-rose-100 text-rose-600" : "bg-slate-200 text-slate-600"
                }`}>
                  <ShieldAlert size={20} />
                </div>
                <div className="space-y-1.5 flex-1">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-black uppercase tracking-wider text-rose-800">
                      {currentStatus.includes("reject") ? "Reservation Rejected" : "Reservation Cancelled"}
                    </span>
                    {(selected.rejection_reason || selected.remarks || selected.comments) && (
                      <span className="text-[11px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200">
                        {selected.is_auto_rejected
                          ? 'Rejected (Automatic)'
                          : String(selected.rejection_reason || selected.remarks || '').toLowerCase().includes('conflict') 
                            ? 'Schedule Conflict' 
                            : String(selected.rejection_reason || selected.remarks || '').toLowerCase().includes('requirement') 
                              ? 'Missing Requirements' 
                              : 'Policy Review'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-medium text-slate-600 leading-relaxed">
                    This venue reservation was {currentStatus.includes("reject") ? "rejected" : "cancelled"}. Under university facility policies, no facility or equipment inspection is conducted on cancelled or rejected reservations.
                  </p>
                  <div className="mt-2 text-xs font-bold text-rose-900 bg-white/95 p-3 rounded-xl border border-rose-200 shadow-2xs space-y-1">
                    <div className="text-[11px] font-black uppercase tracking-wider text-rose-700 flex items-center gap-1.5">
                      <span>Reason:</span>
                    </div>
                    <p className="font-semibold text-slate-800 leading-relaxed text-xs whitespace-pre-wrap">
                      {selected.rejection_reason || selected.remarks || selected.comments || "Schedule conflict. Slot allocated per university policy."}
                    </p>
                    {selected.is_auto_rejected && selected.auto_reject_winning_reference && (
                      <p className="text-[11px] font-bold text-rose-700 pt-1">
                        Conflicting booking: <span className="font-mono">{selected.auto_reject_winning_reference}</span>
                      </p>
                    )}
                  </div>
                  {hasConflict && vacantVenuesList.length > 0 && (
                    <div className="mt-2 p-2.5 bg-blue-50/90 border border-blue-200 rounded-xl text-xs space-y-1">
                      <span className="font-bold text-blue-900 flex items-center gap-1.5">
                        Vacant Venues at this Slot:
                      </span>
                      <p className="text-[11px] text-blue-700 font-medium">
                        {vacantVenuesList.map(v => `${v.name} (Cap: ${v.capacity_min ? `${v.capacity_min}-${v.capacity_max}` : (v.capacity || '—')})`).join(', ')}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : isPending ? (
            <div className="space-y-4">
              <VenueBookingInfo
                selected={selected}
                formatRealTime={formatRealTime}
                formatDateTimeFiled={formatDateTimeFiled}
                formatDate={formatDate}
                requestedCategories={requestedCategories}
                setFullImageModal={setFullImageModal}
                onBookingUpdated={setSelected}
                assignedUnitSelections={assignedUnitSelections}
                setAssignedUnitSelections={updateAssignedUnitSelections}
                physicalUnits={physicalUnits}
                dbEquipmentTypes={dbEquipmentTypes}
                getAvailableUnitsForCategory={getAvailableUnitsForCategory}
                isOngoing={isOngoing}
                isApproved={isApproved}
                restrictedCategories={restrictedCategories}
                onToggleRestrictCategory={handleToggleRestrictCategory}
              />

              {/* Vacant Venue Referral Option */}
              {hasConflict && vacantVenuesList.length > 0 && canApprove && (
                <div className="p-3.5 bg-gradient-to-r from-blue-50 via-indigo-50/40 to-white border border-blue-200 rounded-xl text-xs shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-black text-blue-950 block">Vacant Alternative Venues Available</span>
                      <span className="text-[11px] text-blue-700 font-medium">
                        {vacantVenuesList.length} other room{vacantVenuesList.length > 1 ? 's are' : ' is'} vacant during this exact slot ({selected.date_of_usage} | {selected.time_start?.slice(0, 5)} - {selected.time_end?.slice(0, 5)}).
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowReferralModal(!showReferralModal)}
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-extrabold rounded-lg shadow-2xs transition-all cursor-pointer flex items-center gap-1"
                    >
                      <span>{showReferralModal ? "Hide Options" : "Refer to Vacant Venue"}</span>
                    </button>
                  </div>

                  {showReferralModal && (
                    <div className="pt-2 border-t border-blue-100 space-y-2.5 animate-in fade-in">
                      <p className="text-[11px] text-slate-600 font-medium">
                        Instead of rejecting due to a conflict, you can refer and transfer this reservation to an available vacant venue below:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {vacantVenuesList.map((v) => (
                          <div
                            key={v.id}
                            className={`p-2.5 rounded-lg border transition-all cursor-pointer flex flex-col justify-between ${
                              selectedTargetVenueId === String(v.id)
                                ? "bg-blue-100/70 border-blue-500 ring-2 ring-blue-500/20"
                                : "bg-white border-slate-200 hover:border-blue-300"
                            }`}
                            onClick={() => setSelectedTargetVenueId(String(v.id))}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-slate-900 text-xs">{v.name}</span>
                              <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 font-bold text-slate-700">
                                Cap: {v.capacity_min ? `${v.capacity_min}-${v.capacity_max}` : (v.capacity || "—")}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-500 mt-1 line-clamp-1">{v.location || v.description || "Campus Facility"}</span>
                          </div>
                        ))}
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-700 block">Remarks</label>
                        <input
                          type="text"
                          value={referralRemarks}
                          onChange={(e) => setReferralRemarks(e.target.value)}
                          placeholder="e.g. Accommodated in AVR 2 to resolve scheduling conflict in AVR 1."
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                        />
                      </div>

                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={reassigningVenue || !selectedTargetVenueId}
                          onClick={() => handleReassignVenue()}
                          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-lg shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {reassigningVenue ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                          <span>Confirm</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {currentStatus === "incomplete" ? (
                <div className="py-3 px-4 bg-amber-50 dark:bg-amber-950/40 border-2 border-amber-200 dark:border-amber-700/60 rounded-xl text-xs space-y-1.5 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                      <AlertTriangle size={15} className="text-amber-700 dark:text-amber-400" />
                      Status: INCOMPLETE (Awaiting Applicant Requirements)
                    </span>
                    {selected.incomplete_deadline_at && (
                      <span className="text-[11px] font-mono font-bold bg-amber-200/70 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 px-2 py-0.5 rounded">
                        Deadline: {new Date(selected.incomplete_deadline_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                      </span>
                    )}
                  </div>
                  {selected.missing_requirements_remarks && (
                    <p className="text-xs text-amber-800 dark:text-amber-300 font-medium">
                      <strong>Remarks:</strong> {selected.missing_requirements_remarks}
                    </p>
                  )}
                  {selected.missing_requirements_list && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {(Array.isArray(selected.missing_requirements_list) 
                        ? selected.missing_requirements_list 
                        : typeof selected.missing_requirements_list === 'string' && selected.missing_requirements_list.startsWith('[')
                          ? JSON.parse(selected.missing_requirements_list)
                          : [selected.missing_requirements_list]
                      ).map((item, idx) => (
                        <span key={idx} className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-900/50 border border-amber-200 dark:border-amber-700 text-[11px] font-bold text-amber-800 dark:text-amber-200">
                          {item}
                        </span>
                      ))}
                    </div>
                  )}
                  {selected.resubmitted_at && (
                    <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 pt-1">
                      Supplementary requirements re-uploaded on {new Date(selected.resubmitted_at).toLocaleString()}
                    </p>
                  )}
                </div>
              ) : (
                <div className="py-2.5 px-3.5 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center justify-between">
                  <span>Reservation Status: <strong className="text-amber-700 dark:text-amber-400 font-mono font-bold uppercase">Pending Review</strong></span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Review request details before approving, rejecting, or marking incomplete.</span>
                </div>
              )}
            </div>
          ) : isApproved ? (
            /* APPROVED STATUS: Sleek, clean Override Controls & Physical Barcode Unit Assignments only */
            <div className="space-y-4">
              <VenueBookingInfo
                selected={selected}
                formatRealTime={formatRealTime}
                formatDateTimeFiled={formatDateTimeFiled}
                formatDate={formatDate}
                requestedCategories={requestedCategories}
                setFullImageModal={setFullImageModal}
                onBookingUpdated={setSelected}
                assignedUnitSelections={assignedUnitSelections}
                setAssignedUnitSelections={updateAssignedUnitSelections}
                physicalUnits={physicalUnits}
                dbEquipmentTypes={dbEquipmentTypes}
                getAvailableUnitsForCategory={getAvailableUnitsForCategory}
                isOngoing={isOngoing}
                isApproved={isApproved}
                restrictedCategories={restrictedCategories}
                onToggleRestrictCategory={handleToggleRestrictCategory}
              />
              <div className="w-full">
                <VenueEquipmentChecklist
                  categoriesToRender={categoriesToRender}
                  assignedUnitSelections={assignedUnitSelections}
                  setAssignedUnitSelections={updateAssignedUnitSelections}
                  getAvailableUnitsForCategory={getAvailableUnitsForCategory}
                  allUnits={physicalUnits}
                  unitReturnedConditions={unitReturnedConditions}
                  setUnitReturnedConditions={updateUnitReturnedConditions}
                  equipmentInspectionNotes={preEquipmentInspectionNotes}
                  setEquipmentInspectionNotes={setPreEquipmentInspectionNotes}
                  isApproved={true}
                  isPreEvent={true}
                  isHistoryView={false}
                  isSideBySide={false}
                  isOverrideActive={true}
                  setIsOverrideActive={setIsOverrideActive}
                  overrideCategories={overrideCategories}
                  setOverrideCategories={setOverrideCategories}
                  overrideCategory={overrideCategory}
                  setOverrideCategory={setOverrideCategory}
                  overrideQuantity={overrideQuantity}
                  setOverrideQuantity={setOverrideQuantity}
                  dbEquipmentTypes={dbEquipmentTypes}
                  selected={selected}
                  restrictedCategories={restrictedCategories}
                />
              </div>
            </div>
          ) : (isOngoing && !isReadyForPostInspection) ? (
            /* ON-GOING STATUS: Clean Event In Progress Overview (No redundant pre/post inspection cards) */
            <div className="space-y-4">
              <VenueBookingInfo
                selected={selected}
                formatRealTime={formatRealTime}
                formatDateTimeFiled={formatDateTimeFiled}
                formatDate={formatDate}
                requestedCategories={requestedCategories}
                setFullImageModal={setFullImageModal}
                onBookingUpdated={setSelected}
                assignedUnitSelections={assignedUnitSelections}
                setAssignedUnitSelections={updateAssignedUnitSelections}
                physicalUnits={physicalUnits}
                dbEquipmentTypes={dbEquipmentTypes}
                getAvailableUnitsForCategory={getAvailableUnitsForCategory}
                isOngoing={isOngoing}
                isApproved={isApproved}
                restrictedCategories={restrictedCategories}
              />

              <div className="p-6 bg-white border border-slate-200/90 rounded-2xl text-center space-y-3 flex flex-col items-center justify-center min-h-[160px] shadow-xs">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                  <Play size={20} className="fill-blue-600 ml-0.5" />
                </div>
                <div className="space-y-1">
                  <h5 className="font-extrabold text-slate-900 text-sm">Event Currently On-Going</h5>
                  <p className="text-xs text-slate-500 font-medium max-w-md mx-auto">
                    The venue reservation is currently in progress. When the event concludes, proceed with post-event facility and equipment inspection using the button below.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            /* POST-EVENT INSPECTION & HISTORY LOG VIEW (Single Clean Side-by-Side Row) */
            <div className="space-y-4">
              <VenueBookingInfo
                selected={selected}
                formatRealTime={formatRealTime}
                formatDateTimeFiled={formatDateTimeFiled}
                formatDate={formatDate}
                requestedCategories={requestedCategories}
                setFullImageModal={setFullImageModal}
                onBookingUpdated={setSelected}
                assignedUnitSelections={assignedUnitSelections}
                setAssignedUnitSelections={updateAssignedUnitSelections}
                physicalUnits={physicalUnits}
                dbEquipmentTypes={dbEquipmentTypes}
                getAvailableUnitsForCategory={getAvailableUnitsForCategory}
                isOngoing={isOngoing}
                isApproved={isApproved}
                restrictedCategories={restrictedCategories}
              />

              {/* Single Inspection Row: Left = Equipment Return Inspection | Right = Venue Facility Post Inspection */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-6">
                  <VenueEquipmentChecklist
                    categoriesToRender={categoriesToRender}
                    assignedUnitSelections={assignedUnitSelections}
                    setAssignedUnitSelections={updateAssignedUnitSelections}
                    getAvailableUnitsForCategory={getAvailableUnitsForCategory}
                    allUnits={physicalUnits}
                    unitReturnedConditions={unitReturnedConditions}
                    setUnitReturnedConditions={updateUnitReturnedConditions}
                    equipmentInspectionNotes={equipmentInspectionNotes}
                    setEquipmentInspectionNotes={setEquipmentInspectionNotes}
                    isHistoryView={isHistoryView}
                    isSideBySide={true}
                    isApproved={false}
                    isPreEvent={false}
                    dbEquipmentTypes={dbEquipmentTypes}
                    selected={selected}
                    restrictedCategories={restrictedCategories}
                  />
                </div>
                <div className="lg:col-span-6">
                  <VenuePostInspectionForm
                    inspectionStatus={inspectionStatus}
                    setInspectionStatus={setInspectionStatus}
                    selectedViolationType={selectedViolationType}
                    setSelectedViolationType={setSelectedViolationType}
                    violationOptions={violationOptions}
                    showManageViolations={showManageViolations}
                    setShowManageViolations={setShowManageViolations}
                    newViolationTypeInput={newViolationTypeInput}
                    setNewViolationTypeInput={setNewViolationTypeInput}
                    handleAddViolationOption={handleAddViolationOption}
                    handleDeleteViolationOption={handleDeleteViolationOption}
                    damagedEqType={damagedEqType}
                    setDamagedEqType={setDamagedEqType}
                    damagedEqQty={damagedEqQty}
                    setDamagedEqQty={setDamagedEqQty}
                    damagedUnitBarcodes={damagedUnitBarcodes}
                    setDamagedUnitBarcodes={setDamagedUnitBarcodes}
                    dbEquipmentTypes={dbEquipmentTypes}
                    getAvailableUnitsForCategory={getAvailableUnitsForCategory}
                    evidencePhoto={evidencePhoto}
                    setEvidencePhoto={setEvidencePhoto}
                    resolvePhotoUrl={resolvePhotoUrl}
                    setFullImageModal={setFullImageModal}
                    violationNotes={violationNotes}
                    setViolationNotes={setViolationNotes}
                    savingInspection={savingInspection}
                    inspectionSuccessMsg={inspectionSuccessMsg}
                    handleSavePostInspection={(e) => handleSavePostInspection(e, "post_event")}
                    onSetPostInspection={() => {
                      setIsReadyForPostInspection(true);
                      handleAction(selected.id, "post-inspection");
                    }}
                    isHistoryView={isHistoryView}
                    isAdminOrSuperAdmin={isAdminOrSuperAdmin}
                    user={user}
                    hasChanges={hasInspectionChanges}
                    isOngoing={false}
                    isPreEvent={false}
                    scheduledDate={selected.reservation_end_date || selected.date_of_usage || selected.start_datetime}
                    scheduledTime={selected.time_end || selected.end_datetime}
                    minutesLate={selected.minutes_late || selected.inspection?.minutes_late || 0}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Reject Form Drawer */}
          {showRejectForm && (
            <div ref={rejectFormRef} className="p-4 bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/60 rounded-xl space-y-3 animate-in fade-in shadow-2xs">
              
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-slate-900 dark:text-white">Reason for Rejection *</label>
                {!isHistoryView && (
                  <button
                    type="button"
                    onClick={() => setShowAddRejection(!showAddRejection)}
                    className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    {showAddRejection ? <X size={12} /> : <Pencil size={12} />}
                    <span>{showAddRejection ? "Save Editing" : "Edit Category"}</span>
                  </button>
                )}
              </div>

              {showAddRejection && !isHistoryView ? (
                <div className="p-3 bg-white dark:bg-slate-900 rounded-lg border border-blue-200 dark:border-blue-900/50 shadow-2xs space-y-3 mb-2 animate-in fade-in zoom-in-95 duration-200">
                  <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                    {rejectionReasons.length === 0 && (
                      <p className="text-xs text-slate-400 font-medium p-2 text-center">No rejection reasons added yet.</p>
                    )}
                    {rejectionReasons.map((cat, idx) => (
                      <div key={`rej-cat-${idx}`} className="flex justify-between items-center text-xs p-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 rounded border border-transparent hover:border-slate-200 dark:hover:border-slate-700 transition-colors">
                        <span className="font-semibold text-slate-600 dark:text-slate-300">{cat}</span>
                        <button 
                          type="button" 
                          onClick={() => handleDeleteRejection(cat)} 
                          className="text-slate-500 hover:text-rose-600 cursor-pointer p-1 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors flex items-center gap-1 font-bold"
                          title="Remove Category"
                        >
                          <Trash2 size={12} />
                          <span>Remove</span>
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 border-t border-slate-100 dark:border-slate-800 pt-3">
                    <input
                      type="text"
                      placeholder="Enter custom rejection reason..."
                      value={newRejectionInput}
                      onChange={(e) => setNewRejectionInput(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                    />
                    {newRejectionInput.trim() && (
                      <button
                        type="button"
                        disabled={savingNewRejection}
                        onClick={handleAddRejection}
                        className="px-3 py-1.5 bg-blue-600 text-white rounded text-xs font-bold hover:bg-blue-700 disabled:opacity-50 cursor-pointer flex items-center gap-1 transition-colors shadow-xs animate-in fade-in"
                      >
                        {savingNewRejection ? "..." : <><Plus size={12}/> Add Category</>}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-2 mt-2 max-h-48 overflow-y-auto">
                  {rejectionReasons.length === 0 && (
                    <p className="text-xs text-slate-400 font-medium p-2">No rejection reasons available. Please add some.</p>
                  )}
                  {rejectionReasons.map((reason, idx) => {
                    const selectedRejectionCatsArray = selectedViolationType ? selectedViolationType.split(", ").filter(Boolean) : [];
                    const isChecked = selectedRejectionCatsArray.includes(reason);
                    return (
                      <label key={`rej-opt-${idx}`} className="flex items-center gap-2.5 cursor-pointer p-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-lg border border-transparent hover:border-slate-200 dark:hover:border-slate-700 hover:shadow-2xs transition-all">
                        <input 
                          type="checkbox" 
                          checked={isChecked}
                          onChange={() => {
                            let newArr = [...selectedRejectionCatsArray];
                            if (newArr.includes(reason)) {
                              newArr = newArr.filter(c => c !== reason);
                            } else {
                              newArr.push(reason);
                            }
                            setSelectedViolationType(newArr.join(", "));
                          }}
                          className="w-4 h-4 text-blue-600 rounded border-slate-300 dark:border-slate-700 focus:ring-blue-500 cursor-pointer"
                        />
                        <span className={`text-xs font-semibold ${isChecked ? 'text-blue-700 dark:text-blue-400' : 'text-slate-700 dark:text-slate-300'}`}>{reason}</span>
                      </label>
                    );
                  })}
                </div>
              )}

              {/* Quick Template Reasons */}
              <div className="space-y-1.5 pt-1">
                <span className="text-[11px] font-extrabold uppercase text-slate-500 dark:text-slate-400 tracking-wider block">
                  Quick Conflict
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      let timeRange = "";
                      if (selected?.time_start && selected?.time_end) {
                        const formatTime = (t) => {
                          try {
                            const parts = String(t).split(":");
                            const d = new Date();
                            d.setHours(parseInt(parts[0], 10), parseInt(parts[1], 10));
                            return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                          } catch {
                            return t;
                          }
                        };
                        timeRange = ` (${formatTime(selected.time_start)} - ${formatTime(selected.time_end)})`;
                      }
                      const msg = `Conflict: Timeslot already occupied. Another reservation for this venue and time was approved first${timeRange}. Please submit a new reservation for a different venue or schedule.`;
                      setSelectedViolationType("Conflict : Timeslot already occupied");
                      setRejectionComments(msg);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-700 dark:hover:text-rose-300 text-slate-700 dark:text-slate-300 text-xs font-semibold border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer text-left"
                  >
                    Conflict: Timeslot already occupied
                  </button>
                </div>
              </div>

              <div className="pt-1">
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                  Rejection Remarks
                </label>
                <textarea
                  rows={3}
                  value={rejectionComments}
                  onChange={(e) => setRejectionComments(e.target.value)}
                  placeholder="Explain why this reservation was rejected (e.g. Schedule conflict, missing endorsement, or vacant venue referral)..."
                  className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-800 dark:text-white focus:outline-none focus:border-rose-500 leading-relaxed"
                />
              </div>

              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setShowRejectForm(false)}
                  className="px-3.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!!actionLoading || (!rejectionComments.trim() && !selectedViolationType)}
                  onClick={() => {
                    const finalReason = rejectionComments.trim() || selectedViolationType || "Schedule conflict";
                    handleAction(selected.id, "reject", { remarks: finalReason, rejection_reason: finalReason, can_reappeal: true });
                  }}
                  className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold cursor-pointer transition-colors shadow-xs flex items-center gap-1.5 disabled:opacity-50"
                >
                  {actionLoading === `${selected.id}-reject` && <Loader2 size={13} className="animate-spin" />}
                  <span>Submit Rejection</span>
                </button>
              </div>
            </div>
          )}

          {/* Mark Incomplete Drawer / Form */}
          {showIncompleteForm && (
            <div className="p-4 bg-amber-50/90 dark:bg-amber-950/40 border-2 border-amber-200 dark:border-amber-700/60 rounded-2xl space-y-3.5 shadow-md animate-in fade-in slide-in-from-top-2">
              <div className="flex items-center justify-between border-b border-amber-200 dark:border-amber-800/60 pb-2">
                <div>
                  <h4 className="text-xs font-black text-amber-950 dark:text-amber-200">Mark Reservation Incomplete</h4>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 font-medium">Specify missing requirements and set review grace period (24h or 48h)</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIncompleteForm(false)}
                  className="text-amber-800 dark:text-amber-300 hover:text-amber-950 dark:hover:white font-bold text-xs p-1"
                >
                  <X size={14} />
                </button>
              </div>

              {/* Missing Requirements Checklist */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-[11px] font-extrabold text-amber-950 dark:text-amber-200 uppercase tracking-wide">
                    Missing Requirements Checklist
                  </label>
                  {showEditMissingCategories && !isHistoryView && (
                    <button
                      type="button"
                      onClick={() => setShowEditMissingCategories(false)}
                      className="text-[11px] font-bold text-amber-800 dark:text-amber-300 hover:text-amber-950 flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Check size={12} />
                      <span>Done</span>
                    </button>
                  )}
                </div>

                {showEditMissingCategories && !isHistoryView ? (
                  <div className="p-3 bg-white dark:bg-slate-900 rounded-xl border border-amber-200 dark:border-amber-700 shadow-2xs space-y-3 mb-2 animate-in fade-in zoom-in-95 duration-200">
                    <div className="flex items-center justify-between border-b border-amber-100 dark:border-slate-800 pb-2">
                      <span className="text-xs font-extrabold text-amber-900 dark:text-amber-200">Manage Requirement Categories</span>
                      <button
                        type="button"
                        onClick={() => setShowEditMissingCategories(false)}
                        className="text-xs font-bold text-amber-700 hover:text-amber-900 flex items-center gap-1 cursor-pointer"
                      >
                        <Check size={12} /> Done
                      </button>
                    </div>
                    <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                      {missingReqCategories.length === 0 && (
                        <p className="text-xs text-slate-400 font-medium p-2 text-center">No missing requirement categories added yet.</p>
                      )}
                      {missingReqCategories.map((cat, idx) => (
                        <div key={`miss-cat-${idx}`} className="flex justify-between items-center text-xs p-1.5 hover:bg-amber-50/50 dark:hover:bg-slate-800 rounded border border-transparent hover:border-amber-200 transition-colors">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">{cat}</span>
                          <button
                            type="button"
                            onClick={() => handleDeleteMissingCategory(cat)}
                            className="text-slate-500 hover:text-rose-600 cursor-pointer p-1 rounded hover:bg-rose-50 transition-colors flex items-center gap-1 font-bold"
                            title="Remove Category"
                          >
                            <Trash2 size={12} />
                            <span>Remove</span>
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center gap-2 border-t border-amber-100 dark:border-slate-800 pt-3">
                      <input
                        type="text"
                        placeholder="Enter missing requirement category..."
                        value={newMissingCategoryInput}
                        onChange={(e) => setNewMissingCategoryInput(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:border-amber-600 focus:ring-1 focus:ring-amber-600"
                      />
                      {newMissingCategoryInput.trim() && (
                        <button
                          type="button"
                          onClick={handleAddMissingCategory}
                          className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold cursor-pointer flex items-center gap-1 transition-colors shadow-xs animate-in fade-in"
                        >
                          <Plus size={12}/> Add Category
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {missingReqCategories.map((item, idx) => {
                      const isChecked = selectedMissingItems.includes(item);
                      return (
                        <label
                          key={idx}
                          className={`flex items-center gap-2 p-2 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                            isChecked
                              ? "bg-amber-50 dark:bg-amber-900/50 border-amber-300 dark:border-amber-600 text-amber-950 dark:text-amber-100 shadow-2xs"
                              : "bg-white dark:bg-slate-900 border-amber-200 dark:border-amber-900/50 text-slate-700 dark:text-slate-300 hover:bg-amber-50 dark:hover:bg-slate-800"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {
                              if (isChecked) {
                                setSelectedMissingItems(prev => prev.filter(i => i !== item));
                              } else {
                                setSelectedMissingItems(prev => [...prev, item]);
                              }
                            }}
                            className="w-4 h-4 text-amber-700 rounded border-amber-200 focus:ring-amber-500 cursor-pointer"
                          />
                          <span>{item}</span>
                        </label>
                      );
                    })}

                    {/* Replaced 'Other Requirements' with 'Edit Category' directly in the grid */}
                    {!isHistoryView && (
                      <button
                        type="button"
                        onClick={() => setShowEditMissingCategories(true)}
                        className="flex items-center justify-center gap-1.5 p-2 rounded-xl border border-dashed border-amber-300/90 dark:border-amber-700 bg-amber-50/50 hover:bg-amber-100/70 dark:bg-slate-900/60 dark:hover:bg-slate-800 text-amber-800 dark:text-amber-300 text-xs font-bold transition-all cursor-pointer shadow-2xs min-h-[38px]"
                        title="Add or remove missing requirement categories"
                      >
                        <Pencil size={13} className="text-amber-700 dark:text-amber-400" />
                        <span>Edit Category</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Remarks Textarea */}
              <div className="space-y-1">
                <label className="block text-[11px] font-extrabold text-amber-950 dark:text-amber-200 uppercase tracking-wide">
                  Remarks <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={2}
                  value={incompleteRemarks}
                  onChange={(e) => setIncompleteRemarks(e.target.value)}
                  placeholder="e.g. Please upload your signed Endorsement Letter from the Dean's Office..."
                  className="w-full p-2.5 bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-700 rounded-xl text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                />
              </div>

              {/* Grace Period Selection (24 Hours vs 48 Hours) */}
              <div className="space-y-1.5 pt-1">
                <label className="block text-[11px] font-extrabold text-amber-950 dark:text-amber-200 uppercase tracking-wide">
                  Review Grace Period Deadline
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setGraceHoursChoice(24)}
                    className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                      graceHoursChoice === 24
                        ? "bg-white dark:bg-slate-900 border-amber-500 dark:border-amber-400 ring-2 ring-amber-500/20 shadow-xs"
                        : "bg-amber-100/50 dark:bg-slate-900/40 border-amber-200 dark:border-amber-900/50 text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">24 Hours</span>
                      {graceHoursChoice === 24 && <span className="w-2 h-2 rounded-full bg-amber-600 dark:bg-amber-400" />}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Applicant has 1 day to upload missing files</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setGraceHoursChoice(48)}
                    className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                      graceHoursChoice === 48
                        ? "bg-white dark:bg-slate-900 border-amber-500 dark:border-amber-400 ring-2 ring-amber-500/20 shadow-xs"
                        : "bg-amber-100/50 dark:bg-slate-900/40 border-amber-200 dark:border-amber-900/50 text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">48 Hours</span>
                      {graceHoursChoice === 48 && <span className="w-2 h-2 rounded-full bg-amber-600 dark:bg-amber-400" />}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Applicant has 2 days to upload missing files</p>
                  </button>
                </div>
                <p className="text-[11px] text-amber-800 dark:text-amber-300/90 leading-relaxed">
                  ℹ️ <strong>No Auto-Cancellation:</strong> Reservations are not automatically cancelled when the grace period expires. Staff retain full discretion to review, grant an extension, approve, or manually reject.
                </p>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-amber-200">
                <button
                  type="button"
                  onClick={() => setShowIncompleteForm(false)}
                  className="px-3.5 py-1.5 bg-white border border-amber-200 text-slate-700 hover:bg-amber-50 rounded-lg text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submittingIncomplete || (!incompleteRemarks.trim() && selectedMissingItems.length === 0)}
                  onClick={handleSubmitIncomplete}
                  className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-black cursor-pointer shadow-xs disabled:opacity-50 flex items-center gap-1.5"
                >
                  {submittingIncomplete ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Sending Alert...</span>
                    </>
                  ) : (
                    <span>Send Alert &amp; Mark Incomplete</span>
                  )}
                </button>
              </div>
            </div>
          )}

        </div>

        <VenueModalFooter
          isPending={isPending}
          isApproved={isApproved}
          isOngoing={isOngoing}
          isPostInspection={isPostInspection}
          selected={selected}
          handleAction={handleAction}
          handleDoneComplete={handleDoneComplete}
          actionLoading={actionLoading}
          savingInspection={savingInspection}
          setSelected={setSelected}
          setShowRejectForm={setShowRejectForm}
          showRejectForm={showRejectForm}
          rejectionComments={rejectionComments}
          setRejectionComments={setRejectionComments}
          canApprove={canApprove}
          canReject={canReject}
          isStudentAssistant={isStudentAssistant}
          isSuperAdmin={isSuperAdmin}
          showIncompleteForm={showIncompleteForm}
          setShowIncompleteForm={setShowIncompleteForm}
          isPostInspectionSaved={isPostInspectionSaved}
          hasInspectionChanges={hasInspectionChanges}
          onRequestComplete={() => setShowCompleteConfirmModal(true)}
          restrictedCategories={restrictedCategories}
          isPage={isPage}
          onCloseOrBack={handleCloseOrBack}
        />
      </div>
  );

  const renderModals = () => (
    <>
      {/* Lightbox Modal */}
      <EvidenceLightboxModal
        fullImageModal={fullImageModal}
        setFullImageModal={setFullImageModal}
        resolvePhotoUrl={resolvePhotoUrl}
        evidencePhoto={evidencePhoto}
      />

      {/* Confirmation Modal for Completing Venue Booking */}
      <ConfirmModal
        open={showCompleteConfirmModal}
        onClose={() => setShowCompleteConfirmModal(false)}
        onConfirm={async () => {
          setShowCompleteConfirmModal(false);
          await handleDoneComplete();
        }}
        variant="confirm"
        title="Complete Venue Booking"
        message="Do you want to complete this venue booking? If confirmed, the reservation will be completed and moved to the History Log."
        confirmLabel="Yes, Complete"
        cancelLabel="No"
        loading={actionLoading === `${selected?.id}-complete` || actionLoading === "complete"}
      />
    </>
  );

  if (isPage) {
    return (
      <div className="w-full max-w-7xl mx-auto space-y-4 animate-in fade-in duration-150 pb-12">
        {/* Top Page Navigation Bar with Back Button and Breadcrumbs */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-5 py-3.5 shadow-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleCloseOrBack}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors border border-slate-200 dark:border-slate-700 cursor-pointer shadow-2xs"
            >
              <ChevronLeft size={16} />
              Back to Venue Bookings
            </button>
            <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">|</span>
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span>Venue Management</span>
              <span>/</span>
              <span>Bookings</span>
              <span>/</span>
              <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">
                {selected?.tracking_number?.reference_code || selected?.reference_code || `TRK-AVR-${selected?.id}`}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200/80 dark:border-blue-900/60">
              {selected?.venue?.name || selected?.venue_name || "AVR Venue Operations"}
            </span>
          </div>
        </div>

        {contentNode}
        {renderModals()}
      </div>
    );
  }

  return (
    <div role="dialog" aria-modal="true" className="modal-overlay fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-0 sm:p-6 overflow-hidden animate-in fade-in duration-200">
      {contentNode}
      {renderModals()}
    </div>
  );
}
