import { Router } from 'express';
import {
    processDeleteAutomation,
    processEditAutomation,
    processNewAutomation,
    processStarterAutomations,
    processToggleAutomation,
    showAutomations,
    showEditAutomation
} from '../controllers/automations.js';
import {
    finishGoogleLogin,
    processLanguage,
    processLogin,
    processLogout,
    processRegister,
    showLoginForm,
    showStart,
    showRegisterForm,
    startGoogleLogin
} from '../controllers/auth.js';
import {
    downloadBudgetCategories,
    downloadVendorPayments,
    processBudgetLimit,
    processCategoryPlan,
    processDeleteCategory,
    showEditExpense,
    processEditExpense,
    processDeleteExpense,
    processNewCategory,
    processNewExpense,
    processSuggestedCategories,
    showBudget
} from '../controllers/budget.js';
import { processWhatIf, showWhatIf } from '../controllers/what-if.js';
import {
    processDeleteTask,
    processEditTask,
    processExampleTasks,
    processNewTask,
    processToggleTask,
    showChecklist,
    showEditTask
} from '../controllers/checklist.js';
import {
    processJoinByLink,
    processNewWedding,
    processSwitchWedding,
    showWeddingLink,
    processWeddingDate,
    showDashboard,
    showWelcome
} from '../controllers/dashboard.js';
import {
    processSetRsvp,
    processDeleteGuest,
    processEditGuest,
    processImportConfirm,
    processImportPreview,
    processNewGuest,
    showEditGuest,
    showGuests
} from '../controllers/guests.js';
import {
    processClearBoard,
    processDeletePhoto,
    processSavePhoto,
    showInspiration
} from '../controllers/inspiration.js';
import { processAcceptInvite, processDeclineInvite, showInvite } from '../controllers/invites.js';
import {
    processAddLink,
    processAddTrack,
    processAddSection,
    processClearSection,
    processDeleteSection,
    processMoveSection,
    processRenameSection,
    processDeleteTrack,
    processMoveTrack,
    showMusic,
    showMusicExport,
    showMusicSearch
} from '../controllers/music.js';
import {
    processHandover,
    processBecomePlanner,
    processAppearance,
    processReminders,
    processNotifications,
    processVendorTasks,
    processVendorInvite,
    processBusiness,
    processInvite,
    processLeaveWedding,
    processDeleteWedding,
    processDeleteAccount,
    processSettingsLayout,
    processResetSettingsLayout,
    processMemberRole,
    processPassword,
    processEmail,
    processProfile,
    processRemoveMember,
    processShareWithColleague,
    processRevokeInvite,
    processWeddingDetails,
    showSettings
} from '../controllers/settings.js';
import { processConnect, showRefresh, showReturn } from '../controllers/stripe-connect.js';
import { processConnectWebhook, processPayOnline, showPaid } from '../controllers/online-payments.js';
import {
    processAddNavGroup,
    processDeleteNavIcon,
    processMenuLive,
    processNavigation,
    processResetNavigation,
    processSidebar,
    processUploadNavIcon,
    showNavIcon,
    showNavigation
} from '../controllers/navigation.js';
import {
    processSetStatus,
    processDeleteVendor,
    processEditVendor,
    processNewVendor,
    showEditVendor,
    showVendors
} from '../controllers/vendors.js';
import {
    redirectIfLoggedIn,
    redirectIfSignedUp,
    requireLogin,
    requirePlanner,
    requireRealAccount
} from '../middleware/auth.js';
import { processTry, showTry } from '../controllers/trial.js';
import { processDeleteField, processNewField, showFields } from '../controllers/custom-fields.js';
import {
    processHideSetup,
    processNewClientWedding,
    processOpenWedding,
    showPlannerDashboard
} from '../controllers/planner.js';
import { showBusiness, showTeam } from '../controllers/business.js';
import {
    processAcceptAgencyJoin,
    processAgencyInvite,
    processCreateAgency,
    processLeaveAgency,
    processRemoveAgencyMember,
    processRenameAgency,
    processRevokeAgencyInvite,
    showAgency,
    showAgencyJoin
} from '../controllers/agency.js';
import { requireAgencyAdmin } from '../middleware/agency.js';
import { logWeddingSettings } from '../middleware/activity.js';
import {
    processDeleteCostCode,
    processDeleteTimeEntry,
    processEditCostCode,
    processHourlyRate,
    processNewCostCode,
    processNewTimeEntry,
    showTime
} from '../controllers/time.js';
import {
    processBookLead,
    processDeleteLead,
    processDeleteSelectedLeads,
    processEditLead,
    processLeadStage,
    processNewLead,
    showLead,
    showLeads
} from '../controllers/leads.js';
import {
    inviteLimiter,
    invoiceEmailLimiter,
    feedbackLimiter,
    rsvpLimiter,
    rsvpViewLimiter,
    loginLimiter,
    passwordLimiter,
    registerLimiter,
    trialLimiter,
    searchLimiter,
    uploadLimiter,
    inquiryLimiter,
    inquiryViewLimiter,
    calendarFeedLimiter,
    exportLimiter
} from '../middleware/rateLimit.js';
import { processFeedback, showFeedback } from '../controllers/feedback.js';
import {
    loadActiveWedding,
    loadOptionalWedding,
    requireDecisionRight,
    requireInvoiceRight,
    ownVendorOnly,
    refuseVendor,
    requireEditor,
    requireEditorOrVendor,
    requireVendorMember,
    requireEmailLogReader,
    requireOwner,
    requireOwnerEvenLapsed
} from '../middleware/wedding.js';
import { showLanding } from '../controllers/home.js';
import {
    processAssignGuest,
    processDeleteTable,
    processEditTable,
    processNewTable,
    showSeating
} from '../controllers/seating.js';
import {
    processVendorConfirm,
    processItemDone,
    processResetDone,
    showDayOf,
    processDeleteItem,
    processEditItem,
    processNewItem,
    showEditItem,
    showSchedule
} from '../controllers/schedule.js';
import { showCustomCss } from '../controllers/themes.js';
import { processWebsite, showPublicSite, showWebsite } from '../controllers/websites.js';
import {
    processReplaceRsvpLink,
    processRsvp,
    processRsvpLinks,
    processRsvpSettings,
    showRsvp
} from '../controllers/rsvp.js';
import {
    processInquiry,
    processInquiryEmbed,
    processInquiryFields,
    processInquiryForm,
    showInquiry,
    showInquiryEmbed
} from '../controllers/inquiry.js';
import { processDeleteGift, processNewGift, processThanked, showGifts } from '../controllers/gifts.js';
import {
    processAddGuest,
    processDeleteHotel,
    processEditHotel,
    processNewHotel,
    processRemoveGuest,
    showEditHotel,
    showHotels
} from '../controllers/hotels.js';
import {
    processAvailability,
    processDeleteProposal,
    processNewProposal,
    processProposalStatus,
    showComparison
} from '../controllers/proposals.js';
import {
    downloadAppointmentIcs,
    processDeleteAppointment,
    processEditAppointment,
    processNewAppointment,
    showAppointments,
    showEditAppointment
} from '../controllers/appointments.js';
import {
    processAnswers,
    processDeleteMessage,
    processDeletePackage,
    processNewTaxRate,
    processDeleteTaxRate,
    processDeleteQuestionnaire,
    processDeleteSent,
    processEditMessage,
    processEditPackage,
    processEditQuestionnaire,
    processNewMessage,
    processNewPackage,
    processNewQuestionnaire,
    processSendQuestionnaire,
    showEditMessage,
    showEditPackage,
    showEditQuestionnaire,
    showLibrary,
    showNewQuestionnaire,
    showQuestionnaires,
    showSentQuestionnaire,
    showUseMessage
} from '../controllers/library.js';
import {
    processDeleteInstallment,
    processDeleteInvoice,
    processDeleteLine,
    processDeletePayment as processDeleteInvoicePayment,
    processEditInvoice,
    processNewInstallment,
    processNewInvoice,
    processNewLine,
    processDiscount,
    processNewPayment as processNewInvoicePayment,
    processVoid,
    processSendInvoice,
    showInvoice,
    showInvoicePrint,
    showInvoices,
    showReceipt
} from '../controllers/invoices.js';
import { downloadFile, processDeleteFile, processUpload, showFiles } from '../controllers/files.js';
import { parseUpload, verifyUploadCsrf } from '../middleware/upload.js';
import { processArchive, processWrapUpTasks } from '../controllers/wrapup.js';
import { showActivity } from '../controllers/activity.js';
import { showMoneyHistory } from '../controllers/money-history.js';
import { showSentEmails } from '../controllers/emails.js';
import { showCalendar, showSearch } from '../controllers/calendar.js';
import { processCheckout, processPortal, processWebhook, showBilling } from '../controllers/billing.js';
import { showPrivacy, showTerms } from '../controllers/legal.js';
import { showRobots, showSitemap } from '../controllers/seo.js';
import { requireFeature, requirePlannerWrite } from '../middleware/billing.js';
import {
    processCalendarSync,
    processDeleteCalendarAppointment,
    processDeleteEvent,
    processEditCalendarAppointment,
    processEditEvent,
    processNewEvent,
    showCalendarFeed,
    showEditCalendarAppointment,
    showEditEvent
} from '../controllers/calendar-events.js';
import {
    processDeletePiece,
    processDeleteRoom,
    processEditPiece,
    processMovePiece,
    processNewFixture,
    processNewRoom,
    processPieceRoom,
    processPlaceAllTables,
    processPlaceTable,
    processRoom,
    showLayout
} from '../controllers/layout.js';
import {
    processAppColors,
    processAppColorsOff,
    processDeleteColor,
    processNewColor,
    showColors
} from '../controllers/colors.js';
import { showOffline } from '../controllers/offline.js';
import { processEmergency, showEmergency } from '../controllers/emergency.js';
import { downloadAccountExport, downloadWeddingExport } from '../controllers/export.js';
import { processUnsubscribe, showUnsubscribe } from '../controllers/reminders.js';
import {
    processApplyTemplate,
    processApplyWeddingTemplate,
    processDefaultTemplate,
    processDeleteTemplate,
    processEditTemplate,
    processNewTemplate,
    processRenameTemplate,
    processSaveTemplate,
    processSaveWeddingTemplate,
    showEditTemplate,
    showNewTemplate,
    showTemplates
} from '../controllers/templates.js';
import {
    processContract,
    processDeletePayment,
    processEditPayment,
    processNewPayment,
    processPaymentPlan,
    processPaid,
    showEditContract,
    showEditPayment,
    showVendor,
    processRating,
    processClearRating
} from '../controllers/payments.js';
import {
    processAnswer,
    processDeleteDecision,
    processEditDecision,
    processNewDecision,
    processReopen,
    showDecisions,
    showEditDecision
} from '../controllers/decisions.js';

const router = Router();

// Every page of the planner works on the active wedding of a logged-in member. Vendor members are
// refused everywhere (404) except on the few `team` routes written for them, so a new page is
// closed to vendors unless it says otherwise.
const team = [requireLogin, loadActiveWedding];
const member = [...team, refuseVendor];
const editor = [...member, requireEditor];
const owner = [...member, requireOwner];
// The owner's changes to the wedding's details, members and invites, which go in its activity log.
const weddingSettings = [...owner, logWeddingSettings];
// Account pages work with or without an active wedding (a new planner has none yet).
const account = [requireLogin, loadOptionalWedding];
// A person's own things that a lapsed planner keeps reading but no longer changes (couples always can).
const accountWrite = [requireLogin, requirePlannerWrite, loadOptionalWedding];
const planner = [requireLogin, requirePlanner, requirePlannerWrite, loadOptionalWedding];
// Billing itself must work for a planner whose trial or plan has ended.
const leadsPlan = requireFeature('leads');
const businessPlan = requireFeature('business', 'billing.needsBusiness');
const teamPlan = requireFeature('team');
const automationsPlan = requireFeature('automations', 'billing.needsAutomations');
const invoicesPlan = requireFeature('invoices', 'billing.needsInvoices');
const billingPage = [requireLogin, requirePlanner, loadOptionalWedding];

/* Public ------------------------------------------------------------------------------------- */
router.get('/login', redirectIfSignedUp, showLoginForm);
router.post('/login', redirectIfSignedUp, loginLimiter, processLogin);
router.get('/start', redirectIfSignedUp, showStart);
// The playground: anyone not signed in can start a private trial wedding.
router.get('/try', redirectIfLoggedIn, showTry);
// For search engines: what to crawl and which pages to list.
router.get('/robots.txt', showRobots);
router.get('/sitemap.xml', showSitemap);
// Terms and Privacy: public, for visitors and members alike.
router.get('/terms', showTerms);
router.get('/privacy', showPrivacy);
router.post('/try', redirectIfLoggedIn, trialLimiter, processTry);
router.get('/offline', showOffline);
router.get('/css/custom/:key.css', showCustomCss);
router.get('/register', redirectIfSignedUp, showRegisterForm);
router.post('/register', redirectIfSignedUp, registerLimiter, processRegister);
router.post('/logout', processLogout);
router.get('/auth/google', startGoogleLogin);
router.get('/auth/google/callback', finishGoogleLogin);
router.post('/language', processLanguage);
router.get('/invite/:token', showInvite);
// A guest's own RSVP page: the unguessable link is the only key, so no sign-in.
router.get('/rsvp/:token', rsvpViewLimiter, showRsvp);
router.post('/rsvp/:token', rsvpLimiter, processRsvp);
// A wedding's public website (only once published).
router.get('/w/:slug', showPublicSite);
// A planner's public inquiry form: the link's key is the only way in. Each inquiry becomes a lead.
router.get('/inquire/:key', inquiryViewLimiter, showInquiry);
router.post('/inquire/:key', inquiryLimiter, processInquiry);
// The same form framed on the planner's own website (CLD-026): the only page other sites may frame.
router.get('/inquire/:key/embed', inquiryViewLimiter, showInquiryEmbed);
router.post('/inquire/:key/embed', inquiryLimiter, processInquiryEmbed);
// A person's calendar for calendar apps: the link's token is the only way in (no session).
router.get('/calendar/feed/:token.ics', calendarFeedLimiter, showCalendarFeed);

/* Logged in, no wedding needed ------------------------------------------------------------------ */
router.get('/welcome', requireLogin, showWelcome);
// requirePlannerWrite only limits planners: a planner whose plan ended starts no new weddings.
router.post('/weddings', requireLogin, requirePlannerWrite, processNewWedding);
router.post('/wedding/switch', requireLogin, processSwitchWedding);
// Links in emails: open a page of one wedding, asking first when another wedding is open.
router.get('/wedding/:id/go', requireLogin, loadOptionalWedding, showWeddingLink);
router.post('/invites/join', requireLogin, requireRealAccount, processJoinByLink);
router.post('/invite/:token/accept', requireLogin, requireRealAccount, processAcceptInvite);
router.post('/invite/:token/decline', requireLogin, processDeclineInvite);

/* Planner dashboard ---------------------------------------------------------------------------- */
router.get('/planner', planner, showPlannerDashboard);
router.get('/billing', billingPage, showBilling);
// Founding Planner Program feedback (CLD-105): the controller answers 404 to anyone else.
router.get('/feedback', account, showFeedback);
router.post('/feedback', account, feedbackLimiter, processFeedback);
router.post('/billing/checkout', billingPage, requireRealAccount, processCheckout);
router.post('/billing/portal', billingPage, processPortal);
// Stripe's own calls: the signature is the only way in (no session, no CSRF token).
router.post('/billing/webhook', processWebhook);
router.post('/billing/connect-webhook', processConnectWebhook);
router.post('/planner/setup/hide', planner, processHideSetup);
router.post('/planner/weddings', planner, requireRealAccount, processNewClientWedding);
// Opening a wedding only switches to it, so it stays open to a planner whose plan ended.
router.post('/planner/weddings/:id/open', billingPage, processOpenWedding);
// The business view: one planner's own revenue, pipeline, capacity and weddings at risk. Read-only.
router.get('/business', planner, businessPlan, showBusiness);
// A planning company (Agency plan): its members, invites and seats. Joining one gives no access
// to anyone's weddings; every query starts from the signed-in planner's own membership.
router.get('/agency', billingPage, showAgency);
// The administrator's Team page (decision D2): each planner's totals, never their leads, time or weddings.
// Reads work while the plan has lapsed, like the business view's figures.
router.get('/agency/team', billingPage, teamPlan, requireAgencyAdmin, showTeam);
router.post('/agency', planner, teamPlan, requireRealAccount, processCreateAgency);
router.post('/agency/name', planner, teamPlan, requireAgencyAdmin, processRenameAgency);
router.post(
    '/agency/invites',
    planner,
    teamPlan,
    requireAgencyAdmin,
    requireRealAccount,
    inviteLimiter,
    processAgencyInvite
);
router.post('/agency/invites/:id/delete', planner, requireAgencyAdmin, processRevokeAgencyInvite);
router.post('/agency/members/:userId/delete', planner, requireAgencyAdmin, processRemoveAgencyMember);
// Leaving always works, even when no plan covers the planner any more.
router.post('/agency/leave', billingPage, processLeaveAgency);
// An invite link: any signed-in person can open it; only the invited planner can accept it.
router.get('/agency/join/:token', requireLogin, showAgencyJoin);
router.post('/agency/join/:token/accept', requireLogin, requireRealAccount, inviteLimiter, processAcceptAgencyJoin);
// Time tracking: each planner's own hours, on their weddings (never one where they are a vendor).
router.get('/time', planner, showTime);
router.post('/time', planner, processNewTimeEntry);
router.post('/time/rates', planner, processHourlyRate);
router.post('/time/:id/delete', planner, processDeleteTimeEntry);
// Cost codes: services with their own hourly rate, picked when time is logged. A planner's own,
// and their company's, which only its administrator writes (the model scopes both by user_id).
router.post('/time/codes', planner, processNewCostCode('me'));
router.post('/time/codes/:id/edit', planner, processEditCostCode('me'));
router.post('/time/codes/:id/delete', planner, processDeleteCostCode('me'));
router.post('/agency/codes', planner, teamPlan, requireAgencyAdmin, processNewCostCode('company'));
router.post('/agency/codes/:id/edit', planner, teamPlan, requireAgencyAdmin, processEditCostCode('company'));
router.post('/agency/codes/:id/delete', planner, requireAgencyAdmin, processDeleteCostCode('company'));
// Leads: each planner's own sales pipeline. Booking one creates a client wedding (real accounts only).
router.get('/leads', planner, leadsPlan, showLeads);
router.post('/leads', planner, leadsPlan, processNewLead);
router.post('/leads/form', planner, leadsPlan, requireRealAccount, processInquiryForm);
router.post('/leads/form/fields', planner, leadsPlan, processInquiryFields);
router.post('/leads/delete-selected', planner, leadsPlan, processDeleteSelectedLeads);
router.get('/leads/:id', planner, leadsPlan, showLead);
router.post('/leads/:id/edit', planner, leadsPlan, processEditLead);
router.post('/leads/:id/stage', planner, leadsPlan, processLeadStage);
router.post('/leads/:id/book', planner, leadsPlan, requireRealAccount, processBookLead);
router.post('/leads/:id/delete', planner, leadsPlan, processDeleteLead);

/* Automations (a planner's own rules; see models/automations.js) ------------------------------ */
// Every planner may open the page: on Solo it lists only what already runs by itself (REQ-113).
router.get('/automations', planner, showAutomations);
router.post('/automations', planner, automationsPlan, processNewAutomation);
router.post('/automations/ready-made', planner, automationsPlan, processStarterAutomations);
router.get('/automations/:id', planner, automationsPlan, showEditAutomation);
router.post('/automations/:id/edit', planner, automationsPlan, processEditAutomation);
router.post('/automations/:id/toggle', planner, automationsPlan, processToggleAutomation);
router.post('/automations/:id/delete', planner, automationsPlan, processDeleteAutomation);

/* Dashboard ----------------------------------------------------------------------------------- */
// Visitors who are not signed in get the public landing page; members fall through to their dashboard.
router.get('/', showLanding);
router.get('/', team, showDashboard);
router.post('/wedding/date', owner, processWeddingDate);
router.post('/wedding/archive', owner, processArchive(true));
router.post('/wedding/unarchive', owner, processArchive(false));

/* Decisions ----------------------------------------------------------------------------------- */
const asker = [...member, requireDecisionRight('ask')];
const answerer = [...member, requireDecisionRight('answer')];
router.get('/decisions', member, showDecisions);
// Activity log: every member but vendors can read who changed what (middleware/activity.js writes it).
router.get('/activity', member, showActivity);
// Sent emails (CLD-050): the wedding's owner and its editors (planner's team, or a couple's partner).
router.get('/emails', ...member, requireEmailLogReader, showSentEmails);
router.post('/decisions', asker, processNewDecision);
router.get('/decisions/:id/edit', asker, showEditDecision);
router.post('/decisions/:id/edit', asker, processEditDecision);
router.post('/decisions/:id/reopen', asker, processReopen);
router.post('/decisions/:id/delete', asker, processDeleteDecision);
router.post('/decisions/:id/answer', answerer, processAnswer);

/* Wedding colours ------------------------------------------------------------------------------- */
router.get('/colors', member, showColors);
router.post('/colors', editor, processNewColor);
router.post('/colors/app', editor, processAppColors);
router.post('/colors/app/off', editor, processAppColorsOff);
router.post('/colors/:id/delete', editor, processDeleteColor);

/* Venue layout (member reads, editor changes) ---------------------------------------------------- */
router.get('/layout', team, showLayout);
router.post('/layout/room', editor, processRoom);
router.post('/layout/items', editor, processNewFixture);
router.post('/layout/tables', editor, processPlaceTable);
router.post('/layout/tables/all', editor, processPlaceAllTables);
router.post('/layout/rooms', editor, processNewRoom);
router.post('/layout/rooms/:id/delete', editor, processDeleteRoom);
router.post('/layout/items/:id/room', editor, processPieceRoom);
router.post('/layout/items/:id', editor, processEditPiece);
router.post('/layout/items/:id/move', editor, processMovePiece);
router.post('/layout/items/:id/delete', editor, processDeletePiece);

/* Files (member downloads, editor uploads; uploads are multipart, see middleware/upload.js) ----- */
router.get('/files', member, showFiles);
router.post(
    '/files',
    team,
    requireEditorOrVendor,
    requireRealAccount,
    uploadLimiter,
    parseUpload,
    verifyUploadCsrf,
    processUpload
);
router.get('/files/:id', team, downloadFile);
router.post('/files/:id/delete', editor, processDeleteFile);

/* Wedding website ------------------------------------------------------------------------------ */
router.get('/website', member, showWebsite);
router.post('/website', editor, processWebsite);

/* Event-day schedule ---------------------------------------------------------------------------- */
router.get('/schedule', team, showSchedule);
router.post('/schedule', editor, processNewItem);
router.get('/schedule/day', team, showDayOf);
router.post('/schedule/day/reset', editor, processResetDone);
router.get('/schedule/emergency', editor, showEmergency);
router.post('/schedule/emergency', editor, processEmergency);
router.post('/schedule/:id/done', editor, processItemDone);
router.post('/schedule/:id/confirm', team, requireVendorMember, processVendorConfirm);
router.post('/schedule/template', editor, processSaveTemplate('schedule'));
router.post('/schedule/from-template', editor, processApplyTemplate('schedule'));
router.get('/schedule/:id/edit', editor, showEditItem);
router.post('/schedule/:id/edit', editor, processEditItem);
router.post('/schedule/:id/delete', editor, processDeleteItem);

/* Appointments -------------------------------------------------------------------------------- */
router.get('/appointments', team, showAppointments);
router.get('/appointments/:id/calendar.ics', team, downloadAppointmentIcs);
router.post('/appointments', editor, processNewAppointment);
router.get('/appointments/:id/edit', editor, showEditAppointment);
router.post('/appointments/:id/edit', editor, processEditAppointment);
router.post('/appointments/:id/delete', editor, processDeleteAppointment);

/* Hotel room blocks --------------------------------------------------------------------------- */
router.get('/hotels', member, showHotels);
router.post('/hotels', editor, processNewHotel);
router.get('/hotels/:id/edit', editor, showEditHotel);
router.post('/hotels/:id/edit', editor, processEditHotel);
router.post('/hotels/:id/delete', editor, processDeleteHotel);
router.post('/hotels/:id/guests', editor, processAddGuest);
router.post('/hotels/:id/guests/:guestId/remove', editor, processRemoveGuest);
/* Gifts and thank-you notes ------------------------------------------------------------------- */
router.get('/gifts', member, showGifts);
router.post('/gifts', editor, processNewGift);
router.post('/gifts/:id/thanked', editor, processThanked);
router.post('/gifts/:id/delete', editor, processDeleteGift);

/* Seating chart ------------------------------------------------------------------------------- */
router.get('/seating', member, showSeating);
router.post('/seating/tables', editor, processNewTable);
router.post('/seating/tables/:id/edit', editor, processEditTable);
router.post('/seating/tables/:id/delete', editor, processDeleteTable);
router.post('/seating/guests/:id', editor, processAssignGuest);

/* Budget -------------------------------------------------------------------------------------- */
router.get('/budget', member, showBudget);
router.get('/budget/history', member, showMoneyHistory);
router.get('/budget/categories.csv', member, downloadBudgetCategories);
router.get('/budget/payments.csv', member, downloadVendorPayments);
router.get('/budget/what-if', member, showWhatIf);
router.post('/budget/what-if', editor, processWhatIf);
router.post('/budget/limit', editor, processBudgetLimit);
router.post('/budget/expenses', editor, processNewExpense);
router.get('/budget/expenses/:id/edit', editor, showEditExpense);
router.post('/budget/expenses/:id/edit', editor, processEditExpense);
router.post('/budget/expenses/:id/delete', editor, processDeleteExpense);
router.post('/budget/categories', editor, processNewCategory);
router.post('/budget/categories/suggested', editor, processSuggestedCategories);
router.post('/budget/categories/:id/plan', editor, processCategoryPlan);
router.post('/budget/categories/:id/delete', editor, processDeleteCategory);

/* Checklist ----------------------------------------------------------------------------------- */
router.get('/checklist', member, showChecklist);
router.post('/checklist', editor, processNewTask);
router.post('/checklist/examples', editor, processExampleTasks);
router.post('/checklist/wrap-up', editor, processWrapUpTasks);
router.post('/checklist/template', editor, processSaveTemplate('checklist'));
router.post('/checklist/from-template', editor, processApplyTemplate('checklist'));
router.get('/checklist/:id/edit', editor, showEditTask);
router.post('/checklist/:id/edit', editor, processEditTask);
router.post('/checklist/:id/toggle', editor, processToggleTask);
router.post('/checklist/:id/delete', editor, processDeleteTask);

/* Guests -------------------------------------------------------------------------------------- */
router.get('/guests', member, showGuests);
router.post('/guests', editor, processNewGuest);
router.post('/guests/rsvp-links', editor, processRsvpLinks);
router.post('/guests/rsvp-settings', editor, processRsvpSettings);
router.post('/guests/:id/rsvp-link', editor, processReplaceRsvpLink);
router.post('/guests/import', editor, processImportPreview);
router.post('/guests/import/confirm', editor, processImportConfirm);
router.get('/guests/:id/edit', editor, showEditGuest);
router.post('/guests/:id/edit', editor, processEditGuest);
router.post('/guests/:id/rsvp', editor, processSetRsvp);
router.post('/guests/:id/delete', editor, processDeleteGuest);

/* Vendors ------------------------------------------------------------------------------------- */
router.get('/vendors', member, showVendors);
router.post('/vendors', editor, processNewVendor);
router.get('/vendors/compare', member, showComparison);
router.get('/vendors/:id/edit', editor, showEditVendor);
router.post('/vendors/:id/edit', editor, processEditVendor);
router.post('/vendors/:id/status', editor, processSetStatus);
router.post('/vendors/:id/delete', editor, processDeleteVendor);
router.get('/vendors/:id', team, ownVendorOnly, showVendor);
router.get('/vendors/:id/contract', editor, showEditContract);
router.post('/vendors/:id/contract', editor, processContract);
router.post('/vendors/:id/payments', editor, processNewPayment);
router.post('/vendors/:id/payments/plan', editor, processPaymentPlan);
router.post('/vendors/:id/rating', editor, processRating);
router.post('/vendors/:id/rating/clear', editor, processClearRating);
router.post('/vendors/:id/availability', editor, processAvailability);
router.post('/vendors/:id/proposals', team, requireEditorOrVendor, ownVendorOnly, processNewProposal);
router.post('/vendors/:id/invite', owner, requireRealAccount, inviteLimiter, processVendorInvite);
router.post('/proposals/:id/status', editor, processProposalStatus);
router.post('/proposals/:id/delete', editor, processDeleteProposal);

/* Custom fields on guests, vendors and tasks (member reads, editor changes) --------------------- */
router.get('/fields', member, showFields);
router.post('/fields', editor, processNewField);
router.post('/fields/:id/delete', editor, processDeleteField);

/* Templates (a person's own; see models/templates.js) ------------------------------------------- */
router.get('/templates', account, showTemplates);
router.get('/templates/new', account, showNewTemplate);
router.post('/templates/new', account, processNewTemplate);
router.get('/templates/:id/edit', account, showEditTemplate);
router.post('/templates/:id/edit', account, processEditTemplate);
router.post('/templates/wedding', editor, processSaveWeddingTemplate);
router.post('/templates/:id/apply', editor, processApplyWeddingTemplate);

/* Messages and questionnaires library (account: a person's own; using one needs a wedding; a
   lapsed planner reads but changes nothing, CLD-021).
   Sending and removing questionnaires is asking (the planner); answering is the couple's. ---- */
router.get('/library', account, showLibrary);
router.post('/library/messages', accountWrite, processNewMessage);
router.get('/library/messages/:id/edit', account, showEditMessage);
router.post('/library/messages/:id/edit', accountWrite, processEditMessage);
router.post('/library/messages/:id/delete', accountWrite, processDeleteMessage);
router.get('/library/messages/:id/use', editor, showUseMessage);
// Service packages are a planner's own (the planner chain: a lapsed plan changes nothing).
router.post('/library/packages', planner, processNewPackage);
router.get('/library/packages/:id/edit', planner, showEditPackage);
router.post('/library/packages/:id/edit', planner, processEditPackage);
router.post('/library/packages/:id/delete', planner, processDeletePackage);
router.post('/library/tax-rates', planner, processNewTaxRate);
router.post('/library/tax-rates/:id/delete', planner, processDeleteTaxRate);
router.get('/library/questionnaires/new', account, showNewQuestionnaire);
router.post('/library/questionnaires', accountWrite, processNewQuestionnaire);
router.get('/library/questionnaires/:id/edit', account, showEditQuestionnaire);
router.post('/library/questionnaires/:id/edit', accountWrite, processEditQuestionnaire);
router.post('/library/questionnaires/:id/delete', accountWrite, processDeleteQuestionnaire);
router.get('/questionnaires', member, showQuestionnaires);
router.post('/questionnaires/send', asker, processSendQuestionnaire);
router.get('/questionnaires/:id', member, showSentQuestionnaire);
router.post('/questionnaires/:id/answers', answerer, processAnswers);
router.post('/questionnaires/:id/delete', asker, processDeleteSent);
router.get('/calendar', account, showCalendar);
// Events added on the calendar: personal ones (the person's own), or appointments in a wedding
// they can edit (each controller checks the role in that wedding, not the one open in the header).
router.post('/calendar/events', account, processNewEvent);
router.get('/calendar/events/:id/edit', account, showEditEvent);
router.post('/calendar/events/:id/edit', account, processEditEvent);
router.post('/calendar/events/:id/delete', account, processDeleteEvent);
router.get('/calendar/appointments/:id/edit', account, showEditCalendarAppointment);
router.post('/calendar/appointments/:id/edit', account, processEditCalendarAppointment);
router.post('/calendar/appointments/:id/delete', account, processDeleteCalendarAppointment);
router.post('/calendar/sync', account, requireRealAccount, processCalendarSync);
router.get('/search', account, searchLimiter, showSearch);
router.post('/templates/:id/default', planner, processDefaultTemplate);
router.post('/templates/:id/rename', account, processRenameTemplate);
router.post('/templates/:id/delete', account, processDeleteTemplate);

/* Invoices (planner weddings only): the planner side manages them, the couple reads them, and
   anyone else gets a 404 (see invoicePermissions). ------------------------------------------- */
// Invoices are a Professional and Agency feature (CLD-056): the planner side needs that plan (the
// couple, and a planner whose plan ended, still read them), checked after the role so a refused
// role keeps its own message.
const invoiceReader = [...member, requireInvoiceRight('view'), invoicesPlan];
const invoiceManager = [...member, requireInvoiceRight('manage'), invoicesPlan];
const invoiceRemover = [...member, requireInvoiceRight('remove'), invoicesPlan];
// Paying online (CLD-033): the planner's clients only.
const invoicePayer = [...member, requireInvoiceRight('pay'), invoicesPlan];
router.get('/invoices', invoiceReader, showInvoices);
router.post('/invoices', invoiceManager, processNewInvoice);
router.get('/invoices/:id', invoiceReader, showInvoice);
router.get('/invoices/:id/print', invoiceReader, showInvoicePrint);
router.get('/invoices/:id/payments/:pid/receipt', invoiceReader, showReceipt);
router.post('/invoices/:id/edit', invoiceManager, processEditInvoice);
router.post('/invoices/:id/lines', invoiceManager, processNewLine);
router.post('/invoices/:id/discount', invoiceManager, processDiscount);
router.post('/invoices/:id/lines/:lineId/delete', invoiceManager, processDeleteLine);
router.post('/invoices/:id/installments', invoiceManager, processNewInstallment);
router.post('/invoices/:id/installments/:iid/delete', invoiceManager, processDeleteInstallment);
router.post('/invoices/:id/payments', invoiceManager, processNewInvoicePayment);
router.post('/invoices/:id/payments/:pid/delete', invoiceManager, processDeleteInvoicePayment);
router.post('/invoices/:id/void', invoiceRemover, processVoid);
router.post('/invoices/:id/send', invoiceManager, requireRealAccount, invoiceEmailLimiter, processSendInvoice);
router.post('/invoices/:id/pay', invoicePayer, processPayOnline);
router.get('/invoices/:id/paid', invoicePayer, showPaid);
router.post('/invoices/:id/delete', invoiceRemover, processDeleteInvoice);

/* Vendor payments --------------------------------------------------------------------------------- */
router.get('/payments/:id/edit', editor, showEditPayment);
router.post('/payments/:id/edit', editor, processEditPayment);
router.post('/payments/:id/paid', editor, processPaid);
router.post('/payments/:id/delete', editor, processDeletePayment);

/* Music --------------------------------------------------------------------------------------- */
router.get('/music', member, searchLimiter, showMusic);
router.get('/music/export.txt', member, showMusicExport);
router.get('/music/search', member, searchLimiter, showMusicSearch);
router.post('/music/tracks', editor, processAddTrack);
router.post('/music/links', editor, processAddLink);
router.post('/music/tracks/:id/move', editor, processMoveTrack);
router.post('/music/tracks/:id/delete', editor, processDeleteTrack);
router.post('/music/sections', editor, processAddSection);
router.post('/music/sections/:section/rename', editor, processRenameSection);
router.post('/music/sections/:section/move', editor, processMoveSection);
router.post('/music/sections/:section/delete', editor, processDeleteSection);
router.post('/music/sections/:section/clear', editor, processClearSection);

/* Inspiration --------------------------------------------------------------------------------- */
router.get('/inspiration', member, searchLimiter, showInspiration);
router.post('/inspiration', editor, processSavePhoto);
router.post('/inspiration/clear', editor, processClearBoard);
router.post('/inspiration/:id/delete', editor, processDeletePhoto);

/* Settings ------------------------------------------------------------------------------------ */
router.get('/settings', account, showSettings);
router.post('/settings/profile', account, processProfile);
router.post('/settings/appearance', account, processAppearance);
router.post('/settings/layout', account, processSettingsLayout);
router.post('/settings/layout/reset', account, processResetSettingsLayout);
router.get('/settings/navigation', account, showNavigation);
router.post('/settings/navigation', account, processNavigation);
router.post('/settings/navigation/reset', account, processResetNavigation);
router.post('/settings/navigation/live', account, processMenuLive);
router.post('/settings/navigation/groups', account, processAddNavGroup);
// Menu group icons a person uploads: theirs alone (account-owned), pictures only (multipart, see
// middleware/upload.js), and a trial must sign up first, as for any upload.
router.post(
    '/settings/navigation/icons',
    account,
    requireRealAccount,
    uploadLimiter,
    parseUpload,
    verifyUploadCsrf,
    processUploadNavIcon
);
router.get('/settings/navigation/icons/:id', account, showNavIcon);
router.post('/settings/navigation/icons/:id/delete', account, processDeleteNavIcon);
// Whether the side header is shown or minimized, kept on the account.
router.post('/settings/sidebar', account, processSidebar);
router.post('/settings/reminders', account, processReminders);
router.post('/settings/notifications', account, processNotifications);
router.post('/settings/vendor-tasks', account, processVendorTasks);

/* Reminder emails: the link is signed (utils/unsubscribe.js), so no sign-in and no CSRF token */
router.get('/reminders/unsubscribe', showUnsubscribe);
router.post('/reminders/unsubscribe', processUnsubscribe);
router.post('/settings/business', accountWrite, processBusiness);
router.post('/settings/payments/connect', planner, requireRealAccount, processConnect);
router.get('/settings/payments/refresh', planner, showRefresh);
router.get('/settings/payments/return', planner, showReturn);
router.post('/settings/become-planner', account, requireRealAccount, processBecomePlanner);
router.post('/settings/password', account, requireRealAccount, passwordLimiter, processPassword);
router.post('/settings/email', account, requireRealAccount, passwordLimiter, processEmail);
// Deleting one's own account (models/accounts.js): password-checked, so the same limiter.
router.post('/settings/account/delete', account, requireRealAccount, passwordLimiter, processDeleteAccount);
router.post('/settings/leave', team, processLeaveWedding);
// Data export (CLD-060): the wedding's to its owner (even with a lapsed plan), a person's own data to them.
router.get('/settings/export/wedding.zip', ...member, requireOwnerEvenLapsed, exportLimiter, downloadWeddingExport);
router.get('/settings/export/account.zip', account, exportLimiter, downloadAccountExport);
router.post('/settings/wedding', weddingSettings, processWeddingDetails);
router.post('/settings/wedding/delete', owner, processDeleteWedding);
router.post('/settings/invites', weddingSettings, requireRealAccount, inviteLimiter, processInvite);
router.post('/settings/handover', weddingSettings, requireRealAccount, inviteLimiter, processHandover);
router.post('/settings/invites/:id/delete', weddingSettings, processRevokeInvite);
// Shared client weddings (CLD-018): a planner wedding's owner adds a colleague from their company.
router.post('/settings/members/colleague', weddingSettings, teamPlan, processShareWithColleague);
router.post('/settings/members/:userId/role', weddingSettings, processMemberRole);
router.post('/settings/members/:userId/delete', weddingSettings, processRemoveMember);

export default router;
