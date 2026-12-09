/**
 * The data processing agreement (databehandleravtale) an org admin accepts
 * in the app (docs/spec.md, *The data processing agreement*). The text is
 * built from the Datatilsynet template, in Norwegian.
 *
 * The text is code: a change to it is a new `AGREEMENT_VERSION`, and the
 * acceptance stores the version and `agreementHash()`, so we can always show
 * what an org agreed to. Never edit the text of a version that orgs have
 * accepted. Copy it to a new version instead.
 *
 * `SUB_PROCESSORS` is also the source for the public sub-processor list.
 */
import { createHash } from "node:crypto"

/** Bump on every change to the text, even a typo. */
export const AGREEMENT_VERSION = "0"

export interface SubProcessor {
  name: string
  /** What the vendor does for us, in Norwegian. */
  purpose: string
  /** Where the data is stored or processed. */
  location: string
  /** The legal basis for a transfer out of the EU/EEA, or null when none. */
  transferBasis: string | null
}

const SCC = "EUs standard personvernbestemmelser (SCC)"

/**
 * Every vendor that can see an org's personal data. Anthropic and Gemini are
 * not here: AI is opt-in per org and agreed outside this agreement (spec,
 * *AI is opt-in per organization*). Adding a vendor means a new version and
 * 30 days notice to org admins.
 */
export const SUB_PROCESSORS: readonly SubProcessor[] = [
  {
    name: "WorkOS, Inc.",
    purpose: "Innlogging, organisasjoner og medlemmer (navn, e-post, roller)",
    location: "USA",
    transferBasis: SCC,
  },
  {
    name: "Fly.io, Inc.",
    purpose: "Drift av appen og behandling av skannede sider",
    location: "Sverige (Stockholm)",
    transferBasis: SCC,
  },
  {
    name: "PlanetScale, Inc.",
    purpose: "Database",
    location: "Tyskland (Frankfurt, AWS eu-central-1)",
    transferBasis: SCC,
  },
  {
    name: "Amazon Web Services EMEA SARL",
    purpose: "Lagring av skannede sider og bilder (S3)",
    location: "Irland (eu-west-1)",
    transferBasis: null,
  },
  {
    name: "Cloudflare, Inc.",
    purpose: "Mottak og utsending av e-post",
    location: "Globalt nettverk",
    transferBasis: SCC,
  },
  {
    name: "Functional Software, Inc. (Sentry)",
    purpose: "Feilrapporter (bare id-er, aldri e-post, noter eller tekst fra sidene)",
    location: "[region fylles inn]",
    transferBasis: SCC,
  },
]

/** The processor side. The owner, as a private person, until a company exists. */
const PROCESSOR = "[navn og adresse fylles inn]"

function subProcessorList(): string {
  return SUB_PROCESSORS.map((s) => {
    const basis = s.transferBasis ? ` Overføringsgrunnlag: ${s.transferBasis}.` : ""
    return `- ${s.name}: ${s.purpose}. Sted: ${s.location}.${basis}`
  }).join("\n")
}

/** The full text of the current version, in Markdown. */
export function agreementText(): string {
  return `# Databehandleravtale for Notegruva

Versjon ${AGREEMENT_VERSION}

## 1. Partene

**Behandlingsansvarlig** er organisasjonen (korpset, orkesteret eller bandet) som bruker Notegruva, representert ved den administratoren som godtar avtalen i appen.

**Databehandler** er ${PROCESSOR}, som leverer Notegruva.

Avtalen gjelder fra den godtas i appen, og så lenge organisasjonen bruker Notegruva.

## 2. Formål

Avtalen regulerer hvordan databehandleren behandler personopplysninger på vegne av den behandlingsansvarlige, slik personvernforordningen (GDPR) artikkel 28 krever.

## 3. Hva som behandles

**Formål:** Å ta imot, sortere, lagre og vise organisasjonens noter, og å synkronisere dem til notearkivet organisasjonen ber om.

**Kategorier av registrerte:** Medlemmer og administratorer i organisasjonen, og personer som sender e-post til organisasjonens innsendingsadresse.

**Kategorier av personopplysninger:**

- Navn og e-postadresse til medlemmer, og hvilken rolle de har.
- Hvem som har godkjent et notesett eller en side, og hvem som har bedt om ny skanning av en side.
- Avsenderadresse og emnefelt i e-post som sendes til organisasjonens adresse.
- Godkjente avsenderadresser, og hvem som godkjente dem.
- Innloggingsadresse og innloggingsøkt til eksternt notearkiv, når organisasjonen kobler det til.
- Navn som står på de skannede sidene, for eksempel komponist, arrangør eller et navn skrevet for hånd.

Det behandles ingen særlige kategorier av personopplysninger (artikkel 9).

## 4. Instrukser

Databehandleren behandler opplysningene bare slik denne avtalen beskriver, og etter dokumenterte instrukser fra den behandlingsansvarlige. Bruken av appen er slike instrukser. Databehandleren sier fra straks hvis en instruks etter databehandlerens syn er i strid med personvernregelverket.

Databehandleren bruker ikke opplysningene til egne formål, selger dem ikke og gir dem ikke videre, med unntak av underleverandørene i punkt 7.

## 5. Taushetsplikt

Alle som får tilgang til opplysningene hos databehandleren har taushetsplikt. Taushetsplikten gjelder også etter at avtalen er slutt.

## 6. Sikkerhet

Databehandleren gjennomfører tiltak som gir en sikkerhet tilpasset risikoen (artikkel 32), blant annet:

- All trafikk er kryptert (HTTPS).
- Innlogging skjer via en egen leverandør. I appen ser hver organisasjon bare egne data.
- Bilder av sidene lagres på adresser som ikke kan gjettes.
- Passord til eksterne notearkiv lagres kryptert hos innloggingsleverandøren, ikke i databasen.
- Feilrapporter inneholder ikke e-postadresser, noter eller tekst fra sidene.
- Logg over innkommende e-post slettes etter 12 måneder.

## 7. Underleverandører

Den behandlingsansvarlige gir en generell godkjenning til at databehandleren bruker underleverandører. Disse brukes i dag:

${subProcessorList()}

Databehandleren varsler organisasjonens administratorer på e-post minst 30 dager før en ny underleverandør tas i bruk eller en byttes ut. Den behandlingsansvarlige kan protestere i denne perioden. Hvis partene ikke blir enige, kan den behandlingsansvarlige si opp avtalen.

Databehandleren inngår avtaler med underleverandørene som gir minst samme vern som denne avtalen.

## 8. Overføring ut av EU/EØS

Opplysninger overføres til land utenfor EU/EØS bare med et gyldig overføringsgrunnlag etter kapittel V i forordningen. Grunnlaget for hver underleverandør står i punkt 7.

## 9. Kunstig intelligens

Denne avtalen dekker ikke behandling med KI-modeller fra eksterne leverandører. Slik behandling er deaktivert som standard, og blir bare aktivert etter en egen, skriftlig avtale med organisasjonen.

## 10. Bistand

Databehandleren hjelper den behandlingsansvarlige med å svare på krav fra de registrerte (innsyn, retting, sletting og lignende), og med å oppfylle pliktene i artikkel 32 til 36, så langt det er rimelig ut fra behandlingen.

## 11. Avvik

Databehandleren varsler den behandlingsansvarlige uten ugrunnet opphold, og senest innen 36 timer, etter å ha oppdaget et brudd på personopplysningssikkerheten. Varselet beskriver hva som har skjedd, hvilke opplysninger som er berørt og hva som er gjort.

## 12. Revisjon

Databehandleren gjør tilgjengelig all informasjon som trengs for å vise at avtalen følges, og gir den behandlingsansvarlige mulighet til revisjon, etter rimelig varsel.

## 13. Varighet og sletting

Avtalen varer så lenge organisasjonen bruker Notegruva. Når avtalen opphører, sletter databehandleren alle organisasjonens data, også skannede sider, innen 3 måneder. Før det kan den behandlingsansvarlige be om å få notene sine utlevert. Databehandleren bekrefter slettingen skriftlig når den er gjort.

## 14. Endringer

Endringer i avtalen gis et nytt versjonsnummer og må godtas på nytt av en administrator.

## 15. Lovvalg og verneting

Avtalen reguleres av norsk rett. Tvister løses ved den behandlingsansvarliges alminnelige verneting.
`
}

const TEXT = agreementText()
const HASH = createHash("sha256").update(TEXT).digest("hex")

/** SHA-256 of the current text, hex. Stored with an acceptance. */
export function agreementHash(): string {
  return HASH
}

/** True while the text still has a placeholder; the accept page must not ship like that. */
export function agreementHasPlaceholders(): boolean {
  return /\[[^\]]*fylles inn\]/.test(TEXT)
}
