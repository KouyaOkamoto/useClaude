// 新しいプロジェクトのひな形と、最初に入れておくサンプル。
// .project / .classpath / .settings は本物の Eclipse の形なので、書き出した zip はそのまま Eclipse で開ける。

export const COMPONENT = '.settings/org.eclipse.wst.common.component';

export function projectFiles(name, { web = false, context = name, junit = false } = {}) {
  const builder = (n) => `\t\t<buildCommand>\n\t\t\t<name>${n}</name>\n\t\t\t<arguments>\n\t\t\t</arguments>\n\t\t</buildCommand>\n`;
  const files = {
    '.project': `<?xml version="1.0" encoding="UTF-8"?>
<projectDescription>
	<name>${name}</name>
	<comment></comment>
	<projects>
	</projects>
	<buildSpec>
${builder('org.eclipse.jdt.core.javabuilder')}${web ? builder('org.eclipse.wst.common.project.facet.core.builder') + builder('org.eclipse.wst.validation.validationbuilder') : ''}	</buildSpec>
	<natures>
		<nature>org.eclipse.jdt.core.javanature</nature>
${web ? '\t\t<nature>org.eclipse.wst.common.project.facet.core.nature</nature>\n\t\t<nature>org.eclipse.wst.common.modulecore.ModuleCoreNature</nature>\n' : ''}	</natures>
</projectDescription>
`,
    '.classpath': `<?xml version="1.0" encoding="UTF-8"?>
<classpath>
	<classpathentry kind="src" path="${web ? 'src/main/java' : 'src'}"/>
${junit ? '\t<classpathentry kind="src" output="bin-test" path="test">\n\t\t<attributes>\n\t\t\t<attribute name="test" value="true"/>\n\t\t</attributes>\n\t</classpathentry>\n\t<classpathentry kind="con" path="org.eclipse.jdt.junit.JUNIT_CONTAINER/5"/>\n' : ''}	<classpathentry kind="con" path="org.eclipse.jdt.launching.JRE_CONTAINER/org.eclipse.jdt.internal.debug.ui.launcher.StandardVMType/JavaSE-17"/>
${web ? '\t<classpathentry kind="con" path="org.eclipse.jst.server.core.container/org.eclipse.jst.server.tomcat.runtimeTarget/Tomcat v11.0"/>\n\t<classpathentry kind="con" path="org.eclipse.jst.j2ee.internal.web.container"/>\n' : ''}	<classpathentry kind="output" path="${web ? 'build/classes' : 'bin'}"/>
</classpath>
`,
    '.settings/org.eclipse.core.resources.prefs': 'eclipse.preferences.version=1\nencoding/<project>=UTF-8\n',
    '.settings/org.eclipse.jdt.core.prefs': 'eclipse.preferences.version=1\norg.eclipse.jdt.core.compiler.codegen.targetPlatform=17\norg.eclipse.jdt.core.compiler.compliance=17\norg.eclipse.jdt.core.compiler.release=enabled\norg.eclipse.jdt.core.compiler.source=17\n',
  };
  if (web) {
    files[COMPONENT] = `<?xml version="1.0" encoding="UTF-8"?>
<project-modules id="moduleCoreId" project-version="1.5.0">
    <wb-module deploy-name="${name}">
        <wb-resource deploy-path="/" source-path="/src/main/webapp" tag="defaultRootSource"/>
        <wb-resource deploy-path="/WEB-INF/classes" source-path="/src/main/java"/>
        <property name="context-root" value="${context}"/>
        <property name="java-output-path" value="/${name}/build/classes"/>
    </wb-module>
</project-modules>
`;
    files['.settings/org.eclipse.wst.common.project.facet.core.xml'] = `<?xml version="1.0" encoding="UTF-8"?>
<faceted-project>
  <runtime name="Apache Tomcat v11.0"/>
  <fixed facet="java"/>
  <fixed facet="jst.web"/>
  <fixed facet="wst.jsdt.web"/>
  <installed facet="java" version="17"/>
  <installed facet="jst.web" version="6.1"/>
  <installed facet="wst.jsdt.web" version="1.0"/>
</faceted-project>
`;
    files['src/main/webapp/META-INF/MANIFEST.MF'] = 'Manifest-Version: 1.0\nClass-Path: \n\n';
    files['src/main/webapp/WEB-INF/lib/'] = '';
    files['src/main/java/'] = '';
  } else files['src/'] = '';
  return new Map(Object.entries(files).map(([k, v]) => [`${name}/${k}`, v]));
}

const HELLO = {
  'src/intro/Hello.java': `package intro;

/**
 * 最初のプログラム。
 * Ctrl+F11（ツールバーの ▶）で実行すると、下の「コンソール」に結果が出ます。
 */
public class Hello {

	public static void main(String[] args) {
		System.out.println("こんにちは！");
		System.out.println("Java のバージョン: " + System.getProperty("java.version"));
	}

}
`,
  'src/intro/Greeting.java': `package intro;

import java.util.Scanner;

/**
 * キーボードからの入力。
 * 実行したら「コンソール」をクリックして、名前を打って Enter を押します。
 */
public class Greeting {

	public static void main(String[] args) {
		Scanner scanner = new Scanner(System.in);
		System.out.print("お名前は？ ");
		String name = scanner.nextLine();
		System.out.print("何回あいさつしますか？ ");
		int count = scanner.nextInt();
		for (int i = 1; i <= count; i++) {
			System.out.println(i + ": こんにちは、" + name + "さん");
		}
		scanner.close();
	}

}
`,
  'src/debug/Average.java': `package debug;

/**
 * デバッグの練習。平均点は 75.0 になるはずが、違う値が出ます。
 *
 * 1. total += scores[i]; の行番号の左をダブルクリックして、ブレークポイントを置く
 * 2. F11（ツールバーの虫のアイコン）でデバッグ実行する
 * 3. F6 で1行ずつ進めながら、「変数」ビューで i と total を見る
 */
public class Average {

	public static void main(String[] args) {
		int[] scores = { 60, 70, 80, 90 };
		double average = average(scores);
		System.out.println("平均点: " + average);
	}

	static double average(int[] scores) {
		int total = 0;
		for (int i = 1; i < scores.length; i++) {
			total += scores[i];
		}
		return (double) total / scores.length;
	}

}
`,
};

const JDBC = {
  'sql/setup.sql': `-- 商品テーブルを作る。エディタの上の ▶（または Ctrl+Enter）で実行します。
CREATE DATABASE IF NOT EXISTS shop CHARACTER SET utf8mb4;
USE shop;

DROP TABLE IF EXISTS item;
CREATE TABLE item (
  id INT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(50) NOT NULL,
  price INT NOT NULL
);

INSERT INTO item (name, price) VALUES
  ('ノート', 120),
  ('ボールペン', 100),
  ('消しゴム', 80);

SELECT * FROM item;
`,
  'src/dao/ConnectionFactory.java': `package dao;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;

/** データベースへの接続。PASSWORD は、MySQL の初期設定で決めた root のパスワードに書き換えてください。 */
public class ConnectionFactory {

	private static final String URL = "jdbc:mysql://localhost:3306/shop";
	private static final String USER = "root";
	private static final String PASSWORD = "password";

	public static Connection getConnection() throws SQLException {
		return DriverManager.getConnection(URL, USER, PASSWORD);
	}

}
`,
  'src/dao/Item.java': `package dao;

public record Item(int id, String name, int price) {
}
`,
  'src/dao/ItemDao.java': `package dao;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

public class ItemDao {

	public List<Item> findAll() throws SQLException {
		String sql = "SELECT id, name, price FROM item ORDER BY id";
		List<Item> items = new ArrayList<>();
		try (Connection con = ConnectionFactory.getConnection();
				PreparedStatement ps = con.prepareStatement(sql);
				ResultSet rs = ps.executeQuery()) {
			while (rs.next()) {
				items.add(new Item(rs.getInt("id"), rs.getString("name"), rs.getInt("price")));
			}
		}
		return items;
	}

	public int insert(String name, int price) throws SQLException {
		String sql = "INSERT INTO item (name, price) VALUES (?, ?)";
		try (Connection con = ConnectionFactory.getConnection();
				PreparedStatement ps = con.prepareStatement(sql)) {
			ps.setString(1, name);
			ps.setInt(2, price);
			return ps.executeUpdate();
		}
	}

}
`,
  'src/main/Main.java': `package main;

import java.sql.SQLException;

import dao.Item;
import dao.ItemDao;

/** 先に sql/setup.sql を実行してください。 */
public class Main {

	public static void main(String[] args) throws SQLException {
		ItemDao dao = new ItemDao();
		dao.insert("ふせん", 150);
		for (Item item : dao.findAll()) {
			System.out.println(item.id() + ": " + item.name() + "（" + item.price() + "円）");
		}
	}

}
`,
};

const WEB = {
  'src/main/java/servlet/HelloServlet.java': `package servlet;

import java.io.IOException;

import jakarta.servlet.ServletException;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;

/** ツールバーの ▶ で「サーバーで実行」すると、Tomcat が始まって内部ブラウザーで開きます。 */
@WebServlet("/hello")
public class HelloServlet extends HttpServlet {
	private static final long serialVersionUID = 1L;

	@Override
	protected void doGet(HttpServletRequest request, HttpServletResponse response) throws ServletException, IOException {
		request.getRequestDispatcher("/WEB-INF/jsp/hello.jsp").forward(request, response);
	}

	@Override
	protected void doPost(HttpServletRequest request, HttpServletResponse response) throws ServletException, IOException {
		request.setCharacterEncoding("UTF-8");
		HttpSession session = request.getSession();
		Integer count = (Integer) session.getAttribute("count");
		session.setAttribute("count", count == null ? 1 : count + 1);
		request.setAttribute("name", request.getParameter("name"));
		doGet(request, response);
	}

}
`,
  'src/main/webapp/index.jsp': `<%@ page language="java" contentType="text/html; charset=UTF-8" pageEncoding="UTF-8"%>
<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<title>WebSample</title>
<link rel="stylesheet" href="css/style.css">
</head>
<body>
	<h1>WebSample</h1>
	<p>いまの時刻: <%= java.time.LocalTime.now().withNano(0) %></p>
	<p><a href="\${pageContext.request.contextPath}/hello">サーブレットを開く</a></p>
</body>
</html>
`,
  'src/main/webapp/css/style.css': `body {
	max-width: 40rem;
	margin: 2rem auto;
	font-family: sans-serif;
	line-height: 1.8;
}

h1 {
	border-bottom: 3px solid #3b78c4;
}
`,
  'src/main/webapp/WEB-INF/jsp/hello.jsp': `<%@ page language="java" contentType="text/html; charset=UTF-8" pageEncoding="UTF-8"%>
<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<title>あいさつ</title>
<link rel="stylesheet" href="\${pageContext.request.contextPath}/css/style.css">
</head>
<body>
	<h1>あいさつ</h1>
	<% if (request.getAttribute("name") != null) { %>
	<p>こんにちは、\${name}さん（\${count}回目）</p>
	<% } %>
	<form action="\${pageContext.request.contextPath}/hello" method="post">
		<label>お名前: <input type="text" name="name" required></label>
		<button type="submit">送信</button>
	</form>
	<p><a href="\${pageContext.request.contextPath}/">戻る</a></p>
</body>
</html>
`,
};

const JUNIT = {
  'src/shop/Price.java': `package shop;

/** 税込み価格と送料の計算。1 か所だけ間違いがあります */
public class Price {

	/** 税込み（10%）。1 円未満は切り捨て */
	public static int withTax(int price) {
		if (price < 0) {
			throw new IllegalArgumentException("価格は 0 以上にしてください: " + price);
		}
		return price * 110 / 100;
	}

	/** 送料。税込み 5000 円以上なら無料、それ以外は 500 円 */
	public static int shipping(int total) {
		return total > 5000 ? 0 : 500;
	}

}
`,
  'test/shop/PriceTest.java': `package shop;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/**
 * JUnit 5 のテスト。▶（Ctrl+F11）で実行すると、「JUnit」ビューに結果が出ます。
 *
 * 1. 実行すると、1 つだけ失敗して、バーが赤くなります
 * 2. 失敗したテストを選び、下の「障害トレース」の行番号を押すと、その行へ移ります
 * 3. Price.java を直して、もう一度実行し、バーを緑にしてください
 */
class PriceTest {

	@Test
	@DisplayName("税込み価格は 10% 増し")
	void withTax() {
		assertEquals(1100, Price.withTax(1000));
	}

	@Test
	@DisplayName("1 円未満は切り捨て")
	void roundDown() {
		assertEquals(108, Price.withTax(99));
	}

	@Test
	@DisplayName("マイナスの価格は例外になる")
	void negative() {
		assertThrows(IllegalArgumentException.class, () -> Price.withTax(-1));
	}

	@ParameterizedTest(name = "{0} 円なら送料は {1} 円")
	@CsvSource({ "0, 500", "4999, 500", "5000, 0", "5001, 0" })
	void shipping(int total, int expected) {
		assertEquals(expected, Price.shipping(total));
	}

}
`,
};

export const SAMPLES = {
  HelloJava: { label: 'HelloJava（実行・標準入力・デバッグ）', files: HELLO },
  JUnitSample: { label: 'JUnitSample（JUnit 5 のテスト）', files: JUNIT, junit: true },
  JdbcSample: { label: 'JdbcSample（JDBC で MySQL に接続）', files: JDBC },
  WebSample: { label: 'WebSample（サーブレットと JSP）', files: WEB, web: true },
};
export function sampleFiles(name) {
  const s = SAMPLES[name];
  const all = projectFiles(name, { web: s.web, junit: s.junit });
  for (const [k, v] of Object.entries(s.files)) {
    all.set(`${name}/${k}`, v);
    for (let d = k; d.includes('/');) { d = d.slice(0, d.lastIndexOf('/')); all.delete(`${name}/${d}/`); }
  }
  return all;
}
