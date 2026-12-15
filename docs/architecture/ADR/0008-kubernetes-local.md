# ADR-0008: K3s local mediante k3d

Estado: aceptado · 2026-12-15

**Contexto.** Se requiere K3s para pruebas. El equipo usa Windows 11, con Docker Desktop y Ubuntu en WSL.

**Decisión.** k3d, que ejecuta K3s dentro de contenedores de Docker.

**Alternativas.** Instalar K3s en Ubuntu también es viable, porque systemd está activo, pero deja un servicio
permanente en la distribución. El Kubernetes de Docker Desktop no es K3s.

**Consecuencias.** El clúster se crea y se borra con un comando, sin tocar otros proyectos. Hay que instalar k3d.
