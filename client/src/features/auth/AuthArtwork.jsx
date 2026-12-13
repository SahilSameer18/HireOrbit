import { Brand } from '../../components/ui';

/** Keep the approved pearl orbital scene decorative and independent from the authentication form. */
export function AuthArtwork({ invite }) {
  return (
    <section className="auth-art" aria-label="About HireOrbit">
      <Brand />
      <div className="auth-art-copy">
        <h2>
          {invite ? (
            <>
              You’re invited
              <br />
              to HireOrbit.
            </>
          ) : (
            'HireOrbit'
          )}
        </h2>
        <p>A private job application tracker to help you stay focused and move forward.</p>
      </div>
      <div className="auth-sculpture" aria-hidden="true">
        <div className="sculpture-shadow" />
        <div className="sculpture-orbit sculpture-orbit-back" />
        <div className="sculpture-sphere" />
        <div className="sculpture-orbit sculpture-orbit-front" />
      </div>
      <small>Your search. Your space.</small>
    </section>
  );
}
