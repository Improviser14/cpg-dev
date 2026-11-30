
require("dotenv").config();

const express = require("express");
const path = require("path");
const { Resend } = require("resend");
const { rateLimit } = require("express-rate-limit");


// --------------------------------------------------
// APPLICATION INITIALIZATION
// --------------------------------------------------

const app = express();

// Do not advertise the application framework in HTTP headers.
app.disable("x-powered-by");

const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null;

const CONTACT_SERVICES = {
  general: "General inquiry",
  "digital-intelligence": "Digital Intelligence & Analytics",
  "ai-visibility-geo": "AI Visibility & GEO",
  "optimization-development": "Optimization & Development"
};

function getContactService(value) {
  return (
    typeof value === "string" &&
    Object.hasOwn(CONTACT_SERVICES, value)
  )
    ? value
    : "general";
}


// --------------------------------------------------
// CLOUDFLARE TURNSTILE CONFIGURATION
// --------------------------------------------------

const TURNSTILE_SITE_KEY = process.env.TURNSTILE_SITE_KEY || "";
const TURNSTILE_SECRET_KEY = process.env.TURNSTILE_SECRET_KEY || "";

const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const IS_PRODUCTION = process.env.ENVIRONMENT === "prod";

const TEST_SITE_KEY = "1x00000000000000000000AA";
const TEST_SECRET_KEY = "1x0000000000000000000000000000000AA";

// Pass the public site key to every contact page rendering.
function renderContact(res, options = {}, statusCode = 200) {
  return res.status(statusCode).render("contact", {
    service: "general",
    status: null,
    feedback: null,
    ...options,
    turnstileSiteKey: TURNSTILE_SITE_KEY
  });
}

// Verify the Turnstile token before sending an email.
// Fail closed: errors, missing tokens, and failed verification
// must never allow the email operation to proceed.
async function verifyTurnstile(token) {
  if (
    !TURNSTILE_SECRET_KEY ||
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > 2048
  ) {
    return false;
  }

  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        secret: TURNSTILE_SECRET_KEY,
        response: token
      }),
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) {
      console.error(
        "Turnstile verification service returned:",
        response.status
      );
      return false;
    }

    const result = await response.json();

    if (result.success !== true) {
      console.warn("Contact form: Turnstile verification failed.");
      return false;
    }

    // Verify the expected hostname in production.
    // Cloudflare test keys use test hostnames, so this
    // check applies only to real production submissions.
    if (
      IS_PRODUCTION &&
      !["cpg.dev", "www.cpg.dev"].includes(result.hostname)
    ) {
      console.warn("Contact form: Turnstile hostname mismatch.");
      return false;
    }

    return true;

  } catch (error) {
    console.error(
      "Turnstile verification error:",
      error.message
    );

    return false;
  }
}


// --------------------------------------------------
// PRODUCTION HTTPS REDIRECT
// --------------------------------------------------

if (IS_PRODUCTION) {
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

app.use(express.urlencoded({
  extended: false,
  limit: "20kb",
  inflate: false
}));

app.use(express.json({
  limit: "20kb",
  inflate: false
}));

app.use(express.static(path.join(__dirname, "public")));


// --------------------------------------------------
// PAGE ROUTES
// --------------------------------------------------

app.get("/", (req, res) => {
  res.render("cpg");
});

app.get("/services/digital-intelligence", (req, res) => {
  res.render("digital-intelligence");
});

app.get("/services/ai-visibility-geo", (req, res) => {
  res.render("ai-visibility-geo");
});

app.get("/services/optimization-development", (req, res) => {
  res.render("optimization-development");
});

app.get("/digital-performance-audit", (req, res) => {
  res.render("digital-performance-audit");
});

app.get("/inside-cpg", (req, res) => {
  res.render("inside-cpg");
});

app.get("/about", (req, res) => {
  res.render("about");
});

app.get("/privacy", (req, res) => {
  res.render("privacy");
});


// --------------------------------------------------
// CONTACT FORM — RATE LIMITING
// --------------------------------------------------

const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,

  handler: (req, res) => {
    return renderContact(res, {
      service: getContactService(req.body?.service),
      status: "error",
      feedback:
        "Too many inquiries were submitted. Please try again later."
    }, 429);
  }
});


// --------------------------------------------------
// CONTACT FORM — DISPLAY
// --------------------------------------------------

app.get("/contact", (req, res) => {
  return renderContact(res, {
    service: getContactService(req.query.service),
    status: req.query.sent === "1" ? "success" : null
  });
});


// --------------------------------------------------
// CONTACT FORM — SUBMISSION
// --------------------------------------------------

app.post("/contact", contactLimiter, async (req, res) => {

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

  if (body.website) {
    console.warn("Contact form: Honeypot submission blocked.");
    return res.redirect(303, "/contact");
  }


  // ------------------------------------------------
  // KNOWN SPAM PATTERN PROTECTION
  // ------------------------------------------------

  const isKnownSpam =
    name.toLowerCase() === "test user" &&
    company.toLowerCase() === "test company" &&
    message.toLowerCase() === "test";

  if (isKnownSpam) {
    console.warn("Contact form: Known spam pattern blocked.");
    return res.redirect(303, "/contact");
  }


  // ------------------------------------------------
  // SERVER-SIDE INPUT VALIDATION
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
    return renderContact(res, {
      service,
      status: "error",
      feedback:
        "Please check the required fields and include a message of at least 10 characters."
    }, 400);
  }


  // ------------------------------------------------
  // TURNSTILE CONFIGURATION CHECK
  // ------------------------------------------------

  if (!TURNSTILE_SITE_KEY || !TURNSTILE_SECRET_KEY) {
    console.error("Contact form: Turnstile configuration missing.");

    return renderContact(res, {
      service,
      status: "error",
      feedback:
        "Online inquiries are temporarily unavailable. Please try again later."
    }, 503);
  }

  // Never allow the public Cloudflare test keys in production.
  if (
    IS_PRODUCTION &&
    (
      TURNSTILE_SITE_KEY === TEST_SITE_KEY ||
      TURNSTILE_SECRET_KEY === TEST_SECRET_KEY
    )
  ) {
    console.error("Contact form: Production Turnstile keys required.");

    return renderContact(res, {
      service,
      status: "error",
      feedback:
        "Online inquiries are temporarily unavailable. Please try again later."
    }, 503);
  }


  // ------------------------------------------------
  // VERIFY TURNSTILE BEFORE EMAIL DELIVERY
  // ------------------------------------------------

  const turnstileToken = body["cf-turnstile-response"];

  if (!await verifyTurnstile(turnstileToken)) {
    return renderContact(res, {
      service,
      status: "error",
      feedback:
        "We couldn't verify your submission. Please refresh the page and try again."
    }, 400);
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

    return renderContact(res, {
      service,
      status: "error",
      feedback:
        "Online inquiries are temporarily unavailable. Please email us directly."
    }, 503);
  }


  // ------------------------------------------------
  // SEND EMAIL THROUGH RESEND
  // ------------------------------------------------

  try {
    const { data, error } = await resend.emails.send({
      from: process.env.CONTACT_FROM_EMAIL,
      to: [process.env.CONTACT_TO_EMAIL],
      replyTo: email,

      subject:
        `CPG Development — ${CONTACT_SERVICES[service]}`,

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

    if (error) {
      console.error("Resend delivery failed:", error.message);
      throw new Error("Email delivery failed");
    }

    console.log(
      "Contact inquiry accepted by Resend:",
      data?.id || "No message ID returned"
    );

    return res.redirect(303, "/contact?sent=1");

  } catch (error) {
    console.error("Contact submission error:", error.message);

    return renderContact(res, {
      service,
      status: "error",
      feedback:
        "We couldn't send your inquiry. Please try again or email us directly."
    }, 500);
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

if (IS_PRODUCTION) {
  app.listen(PORT, () => {
    console.log(`CPG Development running on port ${PORT}`);
  });
} else {
  app.listen(PORT, "127.0.0.1", () => {
    console.log(
      `CPG Development running at http://127.0.0.1:${PORT}`
    );
  });
}
