// 「React + Spring Boot」のひな形。画面・API・データベースがつながった、小さなアプリ。
// PC でも使えるように、本物の Maven（mvn package）と Vite（npm run dev）で動く形にしてある。
import { projectFiles } from './samples.js';

const BOOT = '4.2.1';
/** .properties に書く値。\ と、はじめの空白と、制御文字や日本語と、Spring が置き換える ${ */
const property = (s) => s.replace(/[\\\n\r\t]/g, (c) => ({ '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' })[c]).replace(/^ /, '\\ ').replace(/\$\{/g, '\\\\${')
  .replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function reactFiles(name, { database, password }) {
  // テストのフォルダーは Maven の形にする
  const out = projectFiles(name, { web: true, junit: true });
  out.set(`${name}/.classpath`, out.get(`${name}/.classpath`).replace('output="bin-test" path="test"', 'output="build/test-classes" path="src/test/java"'));
  const files = {
    'README.md': `# ${name}

React の画面、Spring Boot の API、MySQL のデータベースがつながった、やることリストです。

## 動かす

\`frontend/src/App.jsx\` を開いて ▶ を押すと、http://localhost:8080/${name}/ が開きます。
データベース \`${database}\` とテーブルは、起動のときに自動で作られます。

## ファイル

| 場所 | 役割 |
| --- | --- |
| \`frontend/src/App.jsx\` | 画面。\`api.js\` の関数で API を呼ぶ |
| \`src/main/java/app/task/TaskController.java\` | API の入り口。URL と、入力チェック |
| \`src/main/java/app/task/TaskRepository.java\` | SQL |
| \`src/main/java/app/task/Task.java\` | 1 件のデータ |
| \`src/main/resources/schema.sql\`、\`data.sql\` | テーブルと、最初のデータ。起動のたびに実行される |
| \`src/main/resources/application.properties\` | データベースの接続先とパスワード |
| \`src/test/java/app/task/TaskControllerTest.java\` | API のテスト。データベースは使わない |

## API

| メソッド | URL | 働き |
| --- | --- | --- |
| GET | \`/api/tasks\` | 一覧 |
| POST | \`/api/tasks\` | 追加。\`{"title": "牛乳を買う"}\` |
| PUT | \`/api/tasks/{id}\` | 変更。\`{"title": "牛乳を買う", "done": true}\` |
| DELETE | \`/api/tasks/{id}\` | 削除 |

入力の間違いは 400 と \`{"message": "…"}\`、ない番号は 404 を返します。

## PC で動かすとき

JDK 17 以上・Maven・Node.js・Tomcat 11・MySQL が要ります。

- API: \`mvn package\` でできる \`target/${name}.war\` を Tomcat に置く
- 画面: \`frontend\` で \`npm install\` と \`npm run dev\`。API への要求は Tomcat に送られる

\`application.properties\` にはパスワードが書いてあります。公開する場所に置かないでください。
`,
    'pom.xml': `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
	<modelVersion>4.0.0</modelVersion>
	<parent>
		<groupId>org.springframework.boot</groupId>
		<artifactId>spring-boot-starter-parent</artifactId>
		<version>${BOOT}</version>
		<relativePath/>
	</parent>
	<groupId>app</groupId>
	<artifactId>${name.replace(/[^\w.-]/g, '-')}</artifactId>
	<version>0.0.1-SNAPSHOT</version>
	<packaging>war</packaging>

	<properties>
		<java.version>17</java.version>
	</properties>

	<dependencies>
		<!-- API と JSON -->
		<dependency>
			<groupId>org.springframework.boot</groupId>
			<artifactId>spring-boot-starter-webmvc</artifactId>
		</dependency>
		<!-- 入力チェック（@Valid） -->
		<dependency>
			<groupId>org.springframework.boot</groupId>
			<artifactId>spring-boot-starter-validation</artifactId>
		</dependency>
		<!-- データベース -->
		<dependency>
			<groupId>org.springframework.boot</groupId>
			<artifactId>spring-boot-starter-jdbc</artifactId>
		</dependency>
		<dependency>
			<groupId>com.mysql</groupId>
			<artifactId>mysql-connector-j</artifactId>
			<scope>runtime</scope>
		</dependency>
		<!-- Tomcat に配備するので、war には入れない -->
		<dependency>
			<groupId>org.springframework.boot</groupId>
			<artifactId>spring-boot-starter-tomcat-runtime</artifactId>
			<scope>provided</scope>
		</dependency>
		<!-- テスト -->
		<dependency>
			<groupId>org.springframework.boot</groupId>
			<artifactId>spring-boot-starter-webmvc-test</artifactId>
			<scope>test</scope>
		</dependency>
	</dependencies>

	<build>
		<finalName>${name}</finalName>
	</build>
</project>
`,
    '.gitignore': '/target/\n/build/\nnode_modules/\ndist/\n',
    'src/main/resources/application.properties': `# データベース。なければ作る
spring.datasource.url=jdbc:mysql://localhost:3306/${database}?createDatabaseIfNotExist=true
spring.datasource.username=root
spring.datasource.password=${property(password)}

# 起動のたびに、schema.sql と data.sql を実行する
spring.sql.init.mode=always
spring.sql.init.encoding=UTF-8

# JSON に boolean や int の項目がないときは、false や 0 にする（既定では 400 になる）
spring.jackson.deserialization.fail-on-null-for-primitives=false
`,
    'src/main/resources/schema.sql': `CREATE TABLE IF NOT EXISTS task (
	id INT PRIMARY KEY AUTO_INCREMENT,
	title VARCHAR(100) NOT NULL,
	done BOOLEAN NOT NULL DEFAULT FALSE
);
`,
    'src/main/resources/data.sql': `-- 空のときだけ入れる
INSERT INTO task (title, done)
SELECT x.title, x.done FROM (
	SELECT 1 AS n, 'React の画面を見る' AS title, TRUE AS done
	UNION ALL SELECT 2, 'やることを追加する', FALSE
	UNION ALL SELECT 3, 'App.jsx を書き換える', FALSE
) x
WHERE NOT EXISTS (SELECT 1 FROM task)
ORDER BY x.n;
`,
    'src/main/java/app/App.java': `package app;

import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.servlet.support.SpringBootServletInitializer;

/** Tomcat に配備すると、ここから Spring Boot が始まる。app パッケージの下の部品は、自動で見つかる */
@SpringBootApplication
public class App extends SpringBootServletInitializer {

	@Override
	protected SpringApplicationBuilder configure(SpringApplicationBuilder builder) {
		return builder.sources(App.class);
	}

}
`,
    'src/main/java/app/ErrorHandler.java': `package app;

import java.util.Map;
import java.util.NoSuchElementException;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** 例外を、画面で使える JSON にする */
@RestControllerAdvice
public class ErrorHandler {

	/** @Valid の入力チェックに引っかかった */
	@ExceptionHandler
	@ResponseStatus(HttpStatus.BAD_REQUEST)
	public Map<String, String> invalid(MethodArgumentNotValidException e) {
		return Map.of("message", e.getBindingResult().getAllErrors().get(0).getDefaultMessage());
	}

	@ExceptionHandler
	@ResponseStatus(HttpStatus.NOT_FOUND)
	public Map<String, String> missing(NoSuchElementException e) {
		return Map.of("message", e.getMessage());
	}

}
`,
    'src/main/java/app/task/Task.java': `package app.task;

/** やること 1 件。JSON にも、テーブルの 1 行にも対応する */
public record Task(int id, String title, boolean done) {
}
`,
    'src/main/java/app/task/TaskForm.java': `package app.task;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** 画面から送られてくる内容 */
public record TaskForm(
		@NotBlank(message = "やることを入力してください") @Size(max = 100, message = "100 文字までで入力してください") String title,
		boolean done) {
}
`,
    'src/main/java/app/task/TaskRepository.java': `package app.task;

import java.util.List;
import java.util.Optional;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Repository;

/** task テーブルの読み書き */
@Repository
public class TaskRepository {

	private final JdbcClient db;

	public TaskRepository(JdbcClient db) {
		this.db = db;
	}

	public List<Task> findAll() {
		return db.sql("SELECT id, title, done FROM task ORDER BY id").query(Task.class).list();
	}

	public Optional<Task> find(int id) {
		return db.sql("SELECT id, title, done FROM task WHERE id = :id").param("id", id).query(Task.class).optional();
	}

	/** 追加して、振られた番号を返す */
	public int insert(String title, boolean done) {
		KeyHolder key = new GeneratedKeyHolder();
		db.sql("INSERT INTO task (title, done) VALUES (:title, :done)").param("title", title).param("done", done).update(key);
		return key.getKey().intValue();
	}

	public void update(Task task) {
		db.sql("UPDATE task SET title = :title, done = :done WHERE id = :id")
				.param("title", task.title()).param("done", task.done()).param("id", task.id()).update();
	}

	public void delete(int id) {
		db.sql("DELETE FROM task WHERE id = :id").param("id", id).update();
	}

}
`,
    'src/main/java/app/task/TaskController.java': `package app.task;

import java.util.List;
import java.util.NoSuchElementException;

import jakarta.validation.Valid;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** やることの API。戻り値は JSON になる */
@RestController
@RequestMapping("/api/tasks")
public class TaskController {

	private final TaskRepository tasks;

	public TaskController(TaskRepository tasks) {
		this.tasks = tasks;
	}

	@GetMapping
	public List<Task> list() {
		return tasks.findAll();
	}

	@PostMapping
	@ResponseStatus(HttpStatus.CREATED)
	public Task add(@Valid @RequestBody TaskForm form) {
		return new Task(tasks.insert(form.title(), form.done()), form.title(), form.done());
	}

	@PutMapping("/{id}")
	public Task change(@PathVariable int id, @Valid @RequestBody TaskForm form) {
		check(id);
		Task task = new Task(id, form.title(), form.done());
		tasks.update(task);
		return task;
	}

	@DeleteMapping("/{id}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void remove(@PathVariable int id) {
		check(id);
		tasks.delete(id);
	}

	private void check(int id) {
		if (tasks.find(id).isEmpty()) throw new NoSuchElementException(id + " 番はありません");
	}

}
`,
    'src/test/java/app/task/TaskControllerTest.java': `package app.task;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** API だけのテスト。TaskRepository は偽物に差し替えるので、データベースは変わらない */
@WebMvcTest(TaskController.class)
class TaskControllerTest {

	@Autowired
	MockMvc mvc;

	@MockitoBean
	TaskRepository tasks;

	@Test
	@DisplayName("一覧を JSON で返す")
	void list() throws Exception {
		when(tasks.findAll()).thenReturn(List.of(new Task(1, "牛乳を買う", false)));
		mvc.perform(get("/api/tasks"))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$[0].title").value("牛乳を買う"));
	}

	@Test
	@DisplayName("追加すると、振られた番号が返る")
	void add() throws Exception {
		when(tasks.insert("本を返す", false)).thenReturn(7);
		mvc.perform(post("/api/tasks").contentType(MediaType.APPLICATION_JSON).content("{\\"title\\": \\"本を返す\\"}"))
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.id").value(7));
	}

	@Test
	@DisplayName("空のままでは追加できない")
	void blank() throws Exception {
		mvc.perform(post("/api/tasks").contentType(MediaType.APPLICATION_JSON).content("{\\"title\\": \\" \\"}"))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.message").value("やることを入力してください"));
		verify(tasks, never()).insert(any(), org.mockito.ArgumentMatchers.anyBoolean());
	}

	@Test
	@DisplayName("ない番号を消そうとすると 404")
	void missing() throws Exception {
		when(tasks.find(99)).thenReturn(Optional.empty());
		mvc.perform(delete("/api/tasks/99")).andExpect(status().isNotFound());
	}

}
`,
    'frontend/index.html': `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>やることリスト</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
`,
    'frontend/package.json': `{
  "name": "frontend",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build"
  },
  "dependencies": {
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^5.0.0",
    "vite": "^7.0.0"
  }
}
`,
    'frontend/vite.config.js': `// PC で npm run dev するときの設定（IDE の中では使われない）
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/${name}/',
  server: { proxy: { '/${name}/api': 'http://localhost:8080' } },
});
`,
    'frontend/src/main.jsx': `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
`,
    'frontend/src/api.js': `// Spring Boot の API を呼ぶ関数。失敗したら、API が返した message を持つ Error を投げる
const TASKS = import.meta.env.BASE_URL + 'api/tasks';

async function call(url, method = 'GET', body) {
  const response = await fetch(url, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message ?? \`通信に失敗しました（\${response.status}）\`);
  }
  return response.status === 204 ? null : response.json();
}

export const listTasks = () => call(TASKS);
export const addTask = (title) => call(TASKS, 'POST', { title });
export const changeTask = (task) => call(\`\${TASKS}/\${task.id}\`, 'PUT', { title: task.title, done: task.done });
export const removeTask = (id) => call(\`\${TASKS}/\${id}\`, 'DELETE');
`,
    'frontend/src/App.jsx': `import { useEffect, useState } from 'react';
import { addTask, changeTask, listTasks, removeTask } from './api.js';
import TaskItem from './TaskItem.jsx';

export default function App() {
  const [tasks, setTasks] = useState(null); // null は、まだ読み込んでいない
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');

  // API を呼んでから、一覧を読み直す
  async function run(action) {
    try {
      await action?.();
      setTasks(await listTasks());
      setError('');
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }

  // 最初に 1 回だけ
  useEffect(() => {
    run();
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (await run(() => addTask(title))) setTitle('');
  }

  return (
    <main>
      <h1>やることリスト</h1>
      <form onSubmit={submit}>
        <input aria-label="やること" placeholder="やることを入力" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button>追加</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {tasks && (
        <>
          <ul>
            {tasks.map((task) => (
              <TaskItem
                key={task.id}
                task={task}
                onToggle={() => run(() => changeTask({ ...task, done: !task.done }))}
                onRemove={() => run(() => removeTask(task.id))}
              />
            ))}
          </ul>
          <p className="count">残り {tasks.filter((task) => !task.done).length} 件</p>
        </>
      )}
    </main>
  );
}
`,
    'frontend/src/TaskItem.jsx': `/** 1 行分。何が起きたかは App に知らせる */
export default function TaskItem({ task, onToggle, onRemove }) {
  return (
    <li className={task.done ? 'done' : ''}>
      <label>
        <input type="checkbox" checked={task.done} onChange={onToggle} />
        <span>{task.title}</span>
      </label>
      <button className="remove" onClick={onRemove}>削除</button>
    </li>
  );
}
`,
    'frontend/src/index.css': `body {
  margin: 0;
  background: #f4f5f7;
  color: #1f2430;
  font-family: system-ui, 'Hiragino Sans', 'Noto Sans JP', sans-serif;
}

main {
  max-width: 520px;
  margin: 40px auto;
  padding: 24px;
  background: #fff;
  border: 1px solid #dfe2e8;
  border-radius: 8px;
}

h1 {
  margin: 0 0 16px;
  font-size: 22px;
}

form {
  display: flex;
  gap: 8px;
}

form input {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid #b9bfca;
  border-radius: 6px;
  font: inherit;
}

button {
  padding: 8px 14px;
  border: 1px solid #2457a6;
  border-radius: 6px;
  background: #2457a6;
  color: #fff;
  font: inherit;
  cursor: pointer;
}

ul {
  margin: 16px 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 0;
  border-bottom: 1px solid #eceef2;
}

li label {
  overflow-wrap: anywhere;
}

li input {
  margin-right: 8px;
}

.done span {
  color: #6b7280;
  text-decoration: line-through;
}

.remove {
  flex: none;
  padding: 4px 10px;
  border-color: #b9bfca;
  background: #fff;
  color: #3b4250;
}

.count {
  margin: 0;
  color: #5b6270;
}

.error {
  margin: 12px 0 0;
  color: #b3261e;
}
`,
  };
  for (const [k, v] of Object.entries(files)) {
    out.set(`${name}/${k}`, v);
    for (let d = k; d.includes('/');) { d = d.slice(0, d.lastIndexOf('/')); out.delete(`${name}/${d}/`); }
  }
  return out;
}
