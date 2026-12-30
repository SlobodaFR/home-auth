import { ReactNode } from 'react';
import { Link } from 'react-router-dom';

const LINK =
  'text-primary underline focus-visible:ring-2 focus-visible:ring-primary outline-none';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-sm">
      <h2 className="font-headline-lg text-headline-lg text-ink tracking-tight">
        {title}
      </h2>
      <div className="flex flex-col gap-sm font-body-md text-body-md text-charcoal leading-relaxed">
        {children}
      </div>
    </section>
  );
}

function List({ children }: { children: ReactNode }) {
  return <ul className="list-disc pl-lg flex flex-col gap-xs">{children}</ul>;
}

/**
 * Public privacy policy (Google requires its address to publish the OAuth application).
 * Every sentence describes what the code does: change it with the behaviour it describes.
 */
export function PrivacyPage() {
  return (
    <main className="bg-soft-cloud min-h-screen p-margin-mobile md:p-margin-desktop">
      <article className="bg-canvas border border-hairline rounded-xl shadow-soft max-w-3xl mx-auto p-lg md:p-xl flex flex-col gap-xl">
        <header className="flex flex-col gap-sm">
          <h1 className="font-headline-xl text-headline-xl text-ink tracking-tight">
            Confidentialité
          </h1>
          <p className="font-body-md text-body-md text-charcoal leading-relaxed">
            Sloboda est un ensemble d'applications privées, réservées à une
            famille et à ses invités. Ce service gère les comptes et la
            connexion à Google Agenda et à Cookidoo. Il n'y a ni publicité, ni
            vente de données.
          </p>
          <p className="font-caption text-caption text-mute">
            Mise à jour&nbsp;: 30 décembre 2026
          </p>
        </header>

        <Section title="Google Agenda">
          <p>
            Un adulte de la famille peut relier un compte Google. Google demande
            alors son accord pour deux droits&nbsp;:
          </p>
          <List>
            <li>voir la liste des agendas du compte&nbsp;;</li>
            <li>
              voir les événements de ces agendas, et en créer, modifier ou
              supprimer.
            </li>
          </List>
          <p>
            Ces droits servent à une seule chose&nbsp;: afficher et gérer les
            agendas de la famille dans ses applications. Seules les applications
            autorisées par l'administrateur et rattachées à la famille y ont
            accès.
          </p>
          <p>Ce qui est gardé :</p>
          <List>
            <li>
              la clé d'accès de longue durée donnée par Google, chiffrée&nbsp;;
              elle n'est jamais donnée aux applications, qui reçoivent seulement
              un accès d'environ une heure&nbsp;;
            </li>
            <li>
              dans l'application Famille, le nom et l'identifiant des agendas,
              chiffrés, avec les réglages d'affichage.
            </li>
          </List>
          <p>
            Les événements ne sont pas enregistrés&nbsp;: l'application Famille
            les garde seulement en mémoire, sur une période d'environ un mois
            passé et trois mois à venir. Si tu actives le résumé du matin, les
            titres de quelques événements du jour sont envoyés chiffrés à ton
            téléphone, par le service de notifications de son fabricant ou de
            ton navigateur.
          </p>
          <p>
            L'utilisation des informations reçues des API Google, et leur
            transfert à une autre application, respectent les{' '}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              className={LINK}
            >
              règles de Google sur les données des utilisateurs
            </a>
            , y compris les exigences d'utilisation limitée («&nbsp;Limited
            Use&nbsp;»). Ces informations ne servent ni à la publicité, ni à
            entraîner des modèles d'intelligence artificielle, et ne sont
            transmises à personne d'autre que les services techniques cités plus
            bas.
          </p>
        </Section>

        <Section title="Ton compte Google personnel">
          <p>
            En plus du compte de la famille, chaque membre peut relier son
            propre compte Google, enfants compris. Google demande les mêmes deux
            droits&nbsp;: voir la liste des agendas du compte, et voir ses
            événements, en créer, modifier ou supprimer.
          </p>
          <List>
            <li>
              Rien ne s'affiche dans les applications tant que tu n'as pas
              choisi, dans l'application elle-même, quels agendas y apparaissent
              et qui peut les voir&nbsp;: c'est toi qui choisis, pas
              l'administrateur ni le responsable de la famille.
            </li>
            <li>
              Seules les applications autorisées par l'administrateur et
              rattachées à ta famille peuvent y accéder. Ni l'administrateur ni
              le responsable ne voient ni ne délient ta connexion&nbsp;; le
              responsable peut seulement te retirer de la famille.
            </li>
            <li>
              La clé d'accès de longue durée donnée par Google est gardée
              chiffrée, comme celle de la famille, et n'est jamais donnée aux
              applications.
            </li>
            <li>
              La connexion est supprimée quand tu cliques sur
              «&nbsp;Délier&nbsp;» dans la page{' '}
              <Link to="/famille" className={LINK}>
                Ma famille
              </Link>
              , quand tu quittes la famille, quand tu en es retiré ou quand elle
              est supprimée.
            </li>
            <li>
              Google n'est averti de la suppression que s'il ne reste plus
              aucune autre connexion Google dans ce service&nbsp;: l'accès peut
              donc rester listé chez Google. Retire-le alors{' '}
              <a
                href="https://myaccount.google.com/connections"
                className={LINK}
              >
                dans ton compte Google
              </a>
              , à tout moment.
            </li>
          </List>
        </Section>

        <Section title="Cookidoo">
          <p>
            Un adulte de la famille peut relier le compte Cookidoo de la famille
            (comptes français seulement) en saisissant son adresse e-mail et son
            mot de passe Cookidoo. Cookidoo ne propose pas d'accès limité&nbsp;:
            ce mot de passe donne accès à tout le compte.
          </p>
          <List>
            <li>
              Le mot de passe, l'adresse e-mail et la session ouverte chez
              Cookidoo sont gardés chiffrés, pour que ce service se reconnecte
              tout seul quand la session expire. Si Cookidoo refuse le mot de
              passe gardé, il est effacé et plus aucune tentative n'est faite
              tant qu'un adulte ne relie pas Cookidoo de nouveau.
            </li>
            <li>
              Les applications autorisées par l'administrateur et rattachées à
              la famille peuvent seulement chercher et lire des recettes (nom,
              portions, ingrédients). Elles ne reçoivent jamais la session ni le
              mot de passe, et ne peuvent jamais écrire dans le compte Cookidoo.
            </li>
            <li>
              Les recettes ne sont pas enregistrées par ce service&nbsp;: elles
              sont lues à la demande.
            </li>
            <li>
              Conséquence assumée&nbsp;: la base de données et la clé de
              chiffrement réunies donnent le mot de passe Cookidoo, et une
              application qui détient le secret de son client peut lire les
              recettes de la famille, jamais écrire.
            </li>
            <li>
              Un adulte clique sur «&nbsp;Délier&nbsp;» dans la page{' '}
              <Link to="/famille" className={LINK}>
                Ma famille
              </Link>
              &nbsp;: le mot de passe et la session gardés sont supprimés, de
              même quand la famille est supprimée. Cela ne ferme pas ta session
              chez Cookidoo&nbsp;: pour la fermer, change ton mot de passe
              Cookidoo.
            </li>
          </List>
        </Section>

        <Section title="Couper l'accès à Google">
          <List>
            <li>
              Un adulte de la famille clique sur «&nbsp;Délier&nbsp;» dans la
              page{' '}
              <Link to="/famille" className={LINK}>
                Ma famille
              </Link>
              &nbsp;: la clé d'accès est supprimée et sa révocation est demandée
              à Google. La suppression de la famille a le même effet.
              L'application Famille garde les réglages des agendas, chiffrés,
              pour un prochain lien.
            </li>
            <li>
              Le titulaire du compte peut aussi retirer l'accès depuis{' '}
              <a
                href="https://myaccount.google.com/connections"
                className={LINK}
              >
                son compte Google
              </a>
              , à tout moment. C'est à faire aussi pour l'ancien compte quand on
              en relie un autre&nbsp;: ici, seule la nouvelle clé d'accès est
              gardée.
            </li>
          </List>
        </Section>

        <Section title="Compte et famille">
          <p>
            Ce service garde l'adresse e-mail, le nom, la photo si tu en ajoutes
            une, le pays et la langue s'ils sont renseignés, la famille et le
            rôle de chaque membre. Un cookie garde la session ouverte&nbsp;;
            aucun cookie ne sert au suivi publicitaire.
          </p>
          <p>
            L'application Famille garde le nom, le rôle et la couleur de chaque
            membre, ses réglages de notification, les appareils qu'il a abonnés
            et les jours où un résumé lui a été envoyé. Les enfants voient les
            événements, avec titre et lieu, des agendas réglés sur «&nbsp;tout
            le monde&nbsp;».
          </p>
          <p>
            Les liens de connexion sont effacés après leur expiration. Le compte
            est gardé jusqu'à ce que tu en demandes la suppression.
          </p>
        </Section>

        <Section title="Où vont les données">
          <List>
            <li>
              Les données et leurs sauvegardes sont sur des serveurs gérés par
              l'administrateur. Une donnée supprimée reste un certain temps dans
              les sauvegardes.
            </li>
            <li>
              Les e-mails de connexion sont envoyés par Resend, qui reçoit
              l'adresse du destinataire.
            </li>
            <li>L'accès à l'application Famille passe par Cloudflare.</li>
            <li>
              Des mesures techniques (durée des requêtes, erreurs, connexions)
              sont envoyées à PostHog, en Europe, sous pseudonyme&nbsp;: sans
              nom, ni e-mail, ni donnée d'agenda. Les journaux techniques
              suivent la même règle.
            </li>
            <li>
              Les polices de cette page viennent de Google Fonts, qui reçoit
              donc l'adresse IP du visiteur.
            </li>
          </List>
        </Section>

        <Section title="Tes droits">
          <p>
            Tu peux demander à voir, corriger ou supprimer tes données en
            écrivant à la personne qui t'a invité. L'adresse de contact figure
            aussi sur l'écran d'autorisation de Google.
          </p>
        </Section>

        <p>
          <Link
            to="/"
            className={`inline-flex items-center min-h-[44px] font-button-md text-button-md ${LINK}`}
          >
            Retour à l'accueil
          </Link>
        </p>
      </article>
    </main>
  );
}
