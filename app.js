
require("dotenv").config();

const express = require("express");
const path = require("path");
const { Resend } = require("resend");
const { rateLimit } = require("express-rate-limit");


// --------------------------------------------------
// APPLICATION INITIALIZATION
// --------------------------------------------------

const app = express();

// Initialize email delivery using server-side credentials.
// API keys must remain in .env locally and Heroku config in production.
const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null;

// Approved service categories for contact inquiries.
const CONTACT_SERVICES = {
  general: "General inquiry",
  "digital-intelligence": "Digital Intelligence & Analytics",
  "ai-visibility-geo": "AI Visibility & GEO",
  "optimization-development": "Optimization & Development"
};

// Validate service values received from URLs or form submissions.
function getContactService(value) {
  return (
    typeof value === "string" &&
    Object.hasOwn(CONTACT_SERVICES, value)
  )
    ? value
    : "general";
}


// --------------------------------------------------
// PRODUCTION HTTPS REDIRECT
// --------------------------------------------------

// Heroku terminates HTTPS at its proxy.
// Redirect production HTTP requests to HTTPS.
if (process.env.ENVIRONMENT === "prod") {
  app.set("trust proxy", 1);

  app.use((req, res, next) => {
    if (!req.secure) {
      return res.redirect(
        301,
        `https://${req.get("host")}${req.originalUrl}`
      );
    }

    next();
  });
}


// --------------------------------------------------
// APPLICATION CONFIGURATION
// --------------------------------------------------

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));


// --------------------------------------------------
// MIDDLEWARE
// --------------------------------------------------

// Parse standard HTML forms and JSON request bodies.
// Limit request sizes and reject compressed request bodies
// to reduce denial-of-service attack exposure.
app.use(express.urlencoded({
  extended: false,
  limit: "20kb",
  inflate: false
}));

app.use(express.json({
  limit: "20kb",
  inflate: false
}));

// Serve CSS, JavaScript, fonts and images.
app.use(express.static(path.join(__dirname, "public")));


// --------------------------------------------------
// PAGE ROUTES
// --------------------------------------------------

// Homepage
app.get("/", (req, res) => {
  res.render("cpg");
});

// Digital Intelligence
app.get("/services/digital-intelligence", (req, res) => {
  res.render("digital-intelligence");
});

// AI Visibility & GEO
app.get("/services/ai-visibility-geo", (req, res) => {
  res.render("ai-visibility-geo");
});

// Optimization & Development
app.get("/services/optimization-development", (req, res) => {
  res.render("optimization-development");
});

// Digital Performance Audit
app.get("/digital-performance-audit", (req, res) => {
  res.render("digital-performance-audit");
});

// Inside CPG: the website itself serves as a living case study.
app.get("/inside-cpg", (req, res) => {
  res.render("inside-cpg");
});

// About CPG
app.get("/about", (req, res) => {
  res.render("about");
});

// Privacy Policy
app.get("/privacy", (req, res) => {
  res.render("privacy");
});


// --------------------------------------------------
// CONTACT FORM — RATE LIMITING
// --------------------------------------------------

// Limit submissions from the same IP address.
// This reduces automated abuse but is not a complete bot defense.
const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,

  handler: (req, res) => {
    return res.status(429).render("contact", {
      service: getContactService(req.body?.service),
      status: "error",
      feedback:
        "Too many inquiries were submitted. Please try again later."
    });
  }
});


// --------------------------------------------------
// CONTACT FORM — DISPLAY
// --------------------------------------------------

// Preserve service context from links such as:
// /contact?service=ai-visibility-geo
app.get("/contact", (req, res) => {
  const service = getContactService(req.query.service);

  res.render("contact", {
    service,
    status: req.query.sent === "1" ? "success" : null,
    feedback: null
  });
});


// --------------------------------------------------
// CONTACT FORM — SUBMISSION
// --------------------------------------------------

// Validate submissions, filter spam, and deliver inquiries through Resend.
app.post("/contact", contactLimiter, async (req, res) => {

  // ------------------------------------------------
  // NORMALIZE INPUT
  // ------------------------------------------------

  const body = req.body || {};

  const name =
    typeof body.name === "string"
      ? body.name.trim()
      : "";

  const email =
    typeof body.email === "string"
      ? body.email.trim()
      : "";

  const company =
    typeof body.company === "string"
      ? body.company.trim()
      : "";

  const message =
    typeof body.message === "string"
      ? body.message.trim()
      : "";

  const service = getContactService(body.service);


  // ------------------------------------------------
  // HONEYPOT SPAM PROTECTION
  // ------------------------------------------------

  // Legitimate visitors should never populate this field.
  // Silently discard submissions that fill the honeypot.
  if (body.website) {
    console.warn(
      "Contact form: Honeypot submission blocked."
    );

    return res.redirect(303, "/contact");
  }


  // ------------------------------------------------
  // KNOWN SPAM PATTERN PROTECTION
  // ------------------------------------------------

  // Block recurring automated test submissions.
  // Match the complete pattern to minimize false positives.
  const isKnownSpam =
    name.toLowerCase() === "test user" &&
    company.toLowerCase() === "test company" &&
    message.toLowerCase() === "test";

  if (isKnownSpam) {
    console.warn(
      "Contact form: Known spam pattern blocked."
    );

    return res.redirect(303, "/contact");
  }


  // ------------------------------------------------
  // SERVER-SIDE VALIDATION
  // ------------------------------------------------

  const validEmail =
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  const validSubmission =
    name.length > 0 &&
    name.length <= 120 &&
    validEmail &&
    email.length <= 254 &&
    company.length <= 160 &&
    message.length >= 10 &&
    message.length <= 5000;

  if (!validSubmission) {
    return res.status(400).render("contact", {
      service,
      status: "error",
      feedback:
        "Please check the required fields and include a message of at least 10 characters."
    });
  }


  // ------------------------------------------------
  // EMAIL CONFIGURATION CHECK
  // ------------------------------------------------

  if (
    !resend ||
    !process.env.CONTACT_FROM_EMAIL ||
    !process.env.CONTACT_TO_EMAIL
  ) {
    console.error(
      "Contact form: Resend environment configuration is incomplete."
    );

    return res.status(503).render("contact", {
      service,
      status: "error",
      feedback:
        "Online inquiries are temporarily unavailable. Please email us directly."
    });
  }


  // ------------------------------------------------
  // SEND EMAIL THROUGH RESEND
  // ------------------------------------------------

  try {
    const { data, error } = await resend.emails.send({
      from: process.env.CONTACT_FROM_EMAIL,
      to: [process.env.CONTACT_TO_EMAIL],

      // Replies go directly to the person submitting the form.
      replyTo: email,

      subject:
        `CPG Development — ${CONTACT_SERVICES[service]}`,

      // Plain-text delivery keeps user input out of HTML markup.
      text: [
        "New CPG Development Contact Inquiry",
        "",
        `Name: ${name}`,
        `Email: ${email}`,
        `Organization: ${company || "Not provided"}`,
        `Service: ${CONTACT_SERVICES[service]}`,
        "",
        "Message:",
        message
      ].join("\n")
    });

    // Resend can return an API error without throwing.
    if (error) {
      console.error(
        "Resend delivery failed:",
        error.message
      );

      throw new Error("Email delivery failed");
    }

    console.log(
      "Contact inquiry accepted by Resend:",
      data?.id || "No message ID returned"
    );

    // Post/Redirect/Get prevents resubmission on page refresh.
    return res.redirect(303, "/contact?sent=1");

  } catch (error) {
    console.error(
      "Contact submission error:",
      error.message
    );

    return res.status(500).render("contact", {
      service,
      status: "error",
      feedback:
        "We couldn't send your inquiry. Please try again or email us directly."
    });
  }
});


// --------------------------------------------------
// 404 — PAGE NOT FOUND
// --------------------------------------------------

app.use((req, res) => {
  res.status(404).send("Page not found");
});


// --------------------------------------------------
// START SERVER
// --------------------------------------------------

const PORT = process.env.PORT || 8080;

if (process.env.ENVIRONMENT === "prod") {

  // Heroku requires binding to the supplied PORT.
  app.listen(PORT, () => {
    console.log(
      `CPG Development running on port ${PORT}`
    );
  });

} else {

  // Bind locally during development.
  app.listen(PORT, "127.0.0.1", () => {
    console.log(
      `CPG Development running at http://127.0.0.1:${PORT}`
    );
  });

}
