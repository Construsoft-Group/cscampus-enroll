import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import ejs from 'ejs';
import enrollmentGroups from './courses.js';

const templateDirectory = fileURLToPath(new URL('./email_templates/', import.meta.url));
const graphBaseUrl = 'https://graph.microsoft.com';
const requestTimeoutMs = 10_000;
const configKeys = [
    'MS_TENANT_ID',
    'MS_CLIENT_ID',
    'MS_CLIENT_SECRET',
    'MS_MAILBOX_EMAIL',
    'MS_SENDER_EMAIL',
];

let cachedToken;
let tokenRequest;

class MailHttpError extends Error {
    constructor(status) {
        super(`HTTP ${status}`);
        this.status = status;
    }
}

async function requestToken(config) {
    const tenant = encodeURIComponent(config.MS_TENANT_ID);
    const response = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            client_id: config.MS_CLIENT_ID,
            client_secret: config.MS_CLIENT_SECRET,
            scope: `${graphBaseUrl}/.default`,
            grant_type: 'client_credentials',
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(requestTimeoutMs),
    });

    if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new MailHttpError(response.status);
    }

    const { access_token: accessToken, expires_in: expiresIn } = await response.json();
    const lifetimeMs = Number(expiresIn) * 1000;
    if (typeof accessToken !== 'string' || !accessToken || !Number.isFinite(lifetimeMs) || lifetimeMs <= 0) {
        throw new Error('Invalid token response');
    }

    cachedToken = { accessToken, expiresAt: Date.now() + lifetimeMs };
    return cachedToken;
}

async function getToken(config) {
    if (cachedToken && cachedToken.expiresAt - Date.now() > 60_000) {
        return cachedToken;
    }

    // Share a refresh across concurrent sends and clear it after success or failure.
    tokenRequest ??= requestToken(config).finally(() => {
        tokenRequest = undefined;
    });
    return tokenRequest;
}

function toGraphRecipients(addresses) {
    return [addresses].flat().map((address) => ({ emailAddress: { address } }));
}

function renderTemplate(filename, data = {}) {
    return ejs.renderFile(path.join(templateDirectory, filename), data);
}

function escapeHtml(value) {
    return ejs.escapeXML(String(value));
}

// All exports resolve to a result, including when called without await by older routes.
async function sendMail(operation, buildMessage) {
    let stage = 'config';
    let clientRequestId;
    let missingConfig;

    try {
        const config = Object.fromEntries(configKeys.map((key) => [key, process.env[key]]));
        missingConfig = configKeys.filter((key) => !config[key]?.trim());
        if (missingConfig.length) {
            throw new Error('Missing mail configuration');
        }

        stage = 'message';
        const { to, bcc, subject, html } = await buildMessage();
        const message = {
            from: { emailAddress: { name: 'Campus Construsoft', address: config.MS_SENDER_EMAIL.trim() } },
            toRecipients: toGraphRecipients(to),
            subject,
            body: { contentType: 'HTML', content: html },
        };
        if (bcc) {
            message.bccRecipients = toGraphRecipients(bcc);
        }

        stage = 'token';
        const token = await getToken(config);

        stage = 'sendMail';
        clientRequestId = randomUUID();
        const mailbox = encodeURIComponent(config.MS_MAILBOX_EMAIL.trim());
        const response = await fetch(`${graphBaseUrl}/v1.0/users/${mailbox}/sendMail`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token.accessToken}`,
                'Content-Type': 'application/json',
                'client-request-id': clientRequestId,
            },
            body: JSON.stringify({ message, saveToSentItems: true }),
            redirect: 'error',
            signal: AbortSignal.timeout(requestTimeoutMs),
        });

        if (response.status !== 202) {
            if (response.status === 401 && cachedToken === token) {
                cachedToken = undefined;
            }
            await response.body?.cancel().catch(() => {});
            throw new MailHttpError(response.status);
        }

        // Graph returns no response body or message ID. Acceptance precedes delivery.
        console.info('[MAIL] Accepted by Microsoft Graph', { operation, clientRequestId });
        return { accepted: true, status: 202, clientRequestId };
    } catch (error) {
        const result = { accepted: false, stage };
        if (error instanceof MailHttpError) result.status = error.status;
        if (clientRequestId) result.clientRequestId = clientRequestId;
        if (stage === 'config' && missingConfig?.length) result.missingConfig = missingConfig;

        // Raw HTTP responses and template errors can contain credentials or personal data.
        console.error('[MAIL] Microsoft Graph acceptance could not be confirmed', { operation, ...result });
        return result;
    }
}

export const sendReceptionConfirmToUser = (newUser) => sendMail('sendReceptionConfirmToUser', async () => ({
    to: newUser.email,
    subject: 'Postulación recibida',
    html: await renderTemplate('beca_mail_aspirante.ejs'),
}));

export function sendInternalEmail(newUser, formName) {
    return sendMail('sendInternalEmail', () => {
        const course = enrollmentGroups.find((entry) => entry.courseId === parseInt(newUser.course_Id));
        const courseName = course ? course.courseName : 'Curso Desconocido';
        const fields = Object.entries(newUser).map(([key, value]) => (
            key === 'course_Id'
                ? `<li>Curso: ${escapeHtml(courseName)}</li>`
                : `<li>${escapeHtml(key)}: ${escapeHtml(value)}</li>`
        ));

        return {
            to: [
                'marketing-es@construsoft.com',
                'camilo.rocha@construsoft.com',
                'juan.diaz@construsoft.com',
                'samantha.Nieto@construsoft.com',
                'felipe.chavez@construsoft.com',
            ],
            subject: `Formulario ${formName}`,
            html: `<h1>Nuevo Registro del formulario ${escapeHtml(formName)}</h1>\n<ul>\n${fields.join('\n')}\n</ul>`,
        };
    });
}

export const sendEnrollNotification = (newUser, course, emailTemplate) => (
    sendMail('sendEnrollNotification', async () => {
        const { courseName, courseLink } = course;
        return {
            to: newUser.email,
            subject: courseName,
            html: await renderTemplate(emailTemplate, { studentName: newUser.firstname, courseName, courseLink }),
        };
    })
);

export const sendEnrollNotificationMultiple = (
    userData, enrolledCourses, packName, matriculaDias, emailTemplate = 'gen_mail_enrolled_multiple.ejs'
) => sendMail('sendEnrollNotificationMultiple', async () => ({
    to: userData.email,
    bcc: ['marketing-es@construsoft.com', 'juan.diaz@construsoft.com'],
    subject: `Matriculación exitosa - ${packName}`,
    html: await renderTemplate(emailTemplate, {
        studentName: userData.firstname,
        enrolledCourses,
        packName,
        totalCourses: enrolledCourses.length,
        matriculaDias,
    }),
}));

export const sendExtensionAppliedNotification = (payload) => (
    sendMail('sendExtensionAppliedNotification', async () => {
        const { toEmail, studentName, courseName, months, courseLink, template = 'enrollment_extension_applied.ejs' } = payload;
        return {
            to: toEmail,
            subject: `Extensión aplicada: ${courseName}`,
            html: await renderTemplate(template, { studentName, courseName, months, courseLink }),
        };
    })
);
