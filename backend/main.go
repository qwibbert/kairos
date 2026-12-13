package main

import (
	"embed"
	"io/fs"
	"log"
	"mime"
	"os"
	"strings"

	"kairos/hooks"
	_ "kairos/migrations"

	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
	"github.com/pocketbase/pocketbase/plugins/migratecmd"
)

//go:embed pb_public/*
var staticFS embed.FS

func main() {
	app := pocketbase.New()

	var hooksDir string
	app.RootCmd.PersistentFlags().StringVar(
		&hooksDir,
		"hooksDir",
		"",
		"the directory with the JS app hooks",
	)

	var hooksWatch bool
	app.RootCmd.PersistentFlags().BoolVar(
		&hooksWatch,
		"hooksWatch",
		true,
		"auto restart the app on pb_hooks file change",
	)

	var hooksPool int
	app.RootCmd.PersistentFlags().IntVar(
		&hooksPool,
		"hooksPool",
		25,
		"the total prewarm goja.Runtime instances for the JS app hooks execution",
	)

	var migrationsDir string
	app.RootCmd.PersistentFlags().StringVar(
		&migrationsDir,
		"migrationsDir",
		"pb_migrations",
		"the directory with the user defined migrations",
	)

	var automigrate bool
	app.RootCmd.PersistentFlags().BoolVar(
		&automigrate,
		"automigrate",
		true,
		"enable/disable auto migrations",
	)

	var indexFallback bool
	app.RootCmd.PersistentFlags().BoolVar(
		&indexFallback,
		"indexFallback",
		true,
		"fallback the request to index.html on missing static path (eg. when pretty urls are used with SPA)",
	)

	app.RootCmd.ParseFlags(os.Args[1:])

	isGoRun := strings.HasPrefix(os.Args[0], os.TempDir())

	// Docs https://pocketbase.io/docs/go-migrations/
	migratecmd.MustRegister(app, app.RootCmd, migratecmd.Config{
		Automigrate: isGoRun,
	})

	// load jsvm (pb_hooks and pb_migrations)
	jsvm.MustRegister(app, jsvm.Config{
		MigrationsDir: migrationsDir,
		HooksDir:      hooksDir,
		HooksWatch:    hooksWatch,
		HooksPoolSize: hooksPool,
	})

	// Not every OS registers the web app manifest extension, and the static handler
	// falls back to text/plain, which browsers warn about.
	if err := mime.AddExtensionType(".webmanifest", "application/manifest+json"); err != nil {
		log.Printf("failed to register the webmanifest mime type: %v", err)
	}

	serveStatic(app)
	hooks.Register(app)

	if err := app.Start(); err != nil {
		log.Fatal(err)
	}
}

func serveStatic(app core.App) {
	// Docs https://pocketbase.io/docs/go-overview/
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		pb_public, err := fs.Sub(staticFS, "pb_public")
		if err != nil {
			return err
		}
		se.Router.GET("/{path...}", apis.Static(pb_public, true)).
			BindFunc(func(e *core.RequestEvent) error {
				path := strings.TrimPrefix(e.Request.PathValue(apis.StaticWildcardParam), "/")

				// The service worker has to arrive as JavaScript. Letting the SPA fallback
				// answer for a missing file turns registration into a MIME type error.
				if path == "service-worker.js" {
					if _, statErr := fs.Stat(pb_public, "service-worker.js"); statErr != nil {
						return e.NotFoundError("", nil)
					}
				}

				e.Response.Header().Set("Cache-Control", cache_control(path))

				return e.Next()
			})
		return se.Next()
	})
}

/*
 * Build output under _app/immutable is content-hashed, so it can be cached forever.
 * Everything else either changes per deployment (index.html, the service worker,
 * the manifest) or is a static file worth caching for a day but not forever.
 */
func cache_control(path string) string {
	switch {
	case strings.HasPrefix(path, "_app/immutable/"):
		return "public, max-age=31536000, immutable"
	case strings.HasPrefix(path, "sounds/"),
		strings.HasPrefix(path, "icons/"),
		path == "favicon.png",
		path == "vines.svg",
		path == "privacy.pdf":
		return "public, max-age=86400"
	default:
		return "no-cache"
	}
}
